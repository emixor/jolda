/**
 * ReAct-цикл агента Жол: модель СТРОГО одним JSON-объектом решает —
 * ответить человеку или вызвать инструмент. До 6 инструментов за ход,
 * инструменты чтения исполняются сразу, запись останавливает цикл
 * и ждёт явного «да» в интерфейсе (карточка подтверждения).
 *
 * Честность по построению: цифры модель берёт из результатов инструментов
 * и контекста Стола; если модель молчит или бредит — deterministic fallback
 * с настоящими числами движка. Ход никогда не падает 5xx и никогда
 * не остаётся без ответа.
 */
import type { AgentAction, AgentMessage } from "@prisma/client";
import { db } from "@/lib/db";
import { chat, extractJson, type ChatMessage } from "@/ai/server";
import { computeLanded } from "@/engine";
import type { LandedOverrides } from "@/engine/landed";
import type { RouteQuote, Shipment } from "@/engine/types";
import {
  TOOL_LABELS_RU,
  TOOL_MANIFEST,
  ToolError,
  VERDICT_RU,
  buildWritePreview,
  executeAction,
  runReadTool,
  type ExecutedAction,
} from "./tools";
import {
  MAX_HISTORY_MESSAGES,
  MAX_TOOL_CALLS_PER_TURN,
  type ActionDecisionResponse,
  type AgentChatResponse,
  type AgentEvent,
  type AgentMode,
  type PendingActionDTO,
  type ShipmentPatchResult,
  type ToolName,
} from "./types";

/* ─────────────────────────── типы и мелочи ─────────────────────────── */

export interface AttachmentInfo {
  id: string;
  filename: string;
  category: string;
  summaryRu: string | null;
  extractedText: string | null;
}

export interface AgentTurnParams {
  sessionId: string;
  message: string;
  mode: AgentMode;
  shipment?: Shipment;
  whatIf?: Record<string, number | null>;
  attachments?: AttachmentInfo[];
}

/** Ответ approve/deny + messageId финальной реплики (для TTS в UI). */
export type DecisionOutcome = ActionDecisionResponse & { messageId?: string };

const CORRECTIVE_JSON =
  "Ответь строго JSON по протоколу без markdown: " +
  '{"action":"reply","text":"..."} или {"action":"tool","tool":"...","args":{...}}.';

const at = () => new Date().toISOString();

function compactJson(value: unknown, cap = 2000): string {
  try {
    const s = JSON.stringify(value) ?? "";
    return s.length > cap ? `${s.slice(0, cap)}…` : s;
  } catch {
    return "[результат не сериализуется]";
  }
}

function safeParseJson(text: string | null | undefined): Record<string, unknown> {
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/* ─────────────────────────── промпт и контекст ─────────────────────────── */

function toolLinesForPrompt(mode: AgentMode): string {
  // В режиме «только чтение» инструменты записи даже не показываем:
  // модель не сможет «случайно» их позвать.
  const visible = TOOL_MANIFEST.filter((t) => mode === "supervised" || t.readOnly);
  return visible
    .map((t) => `- ${t.name} — ${t.descriptionRu}. Аргументы: ${JSON.stringify(t.inputSchema)}`)
    .join("\n");
}

function buildSystemPrompt(mode: AgentMode): string {
  const modeLine =
    mode === "readonly"
      ? "РЕЖИМ: ТОЛЬКО ЧТЕНИЕ. Инструменты записи запрещены — их нет в списке ниже."
      : "РЕЖИМ: ПОД НАДЗОРОМ. Инструменты записи доступны: после вызова правка ляжет на подтверждение человека — не повторяй вызов и не считай её выполненной, пока человек не ответил.";
  return [
    "Ты Жол — торговый ассистент приложения JOLDA для импортёра из Шымкента (Казахстан).",
    "Говори по-русски, земно и коротко (2–5 предложений), без канцелярита и восклицаний.",
    "",
    "ПРОТОКОЛ (строгий): отвечай РОВНО ОДНИМ JSON-объектом без markdown:",
    '{"action":"reply","text":"..."} — ответить человеку;',
    '{"action":"tool","tool":"<имя>","args":{...}} — вызвать инструмент.',
    "Одно действие за раз. Никакого текста вокруг JSON.",
    "",
    "ЧЕСТНОСТЬ: цифры бери ТОЛЬКО из результатов инструментов и контекста. Не выдумывай ставки, курсы, сроки и проценты — их считает движок. Код ТН ВЭД подтверждает брокер. Правку данных делай ТОЛЬКО инструментами записи — человек подтвердит каждое изменение.",
    "",
    modeLine,
    "",
    "ИНСТРУМЕНТЫ:",
    toolLinesForPrompt(mode),
  ].join("\n");
}

/** «Что-если» клиента → оверрайды движка (зеркало whatIfOverrides из стора). */
function whatIfOverridesServer(w?: Record<string, number | null>): LandedOverrides | undefined {
  if (!w) return undefined;
  const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const has = Object.values(w).some((v) => v != null);
  if (!has) return undefined;
  return {
    ...(num(w.usdKzt) ? { fx: { usdKzt: w.usdKzt } } : {}),
    ...(num(w.railFreightUsdPerKg) ? { railFreightUsdPerKg: w.railFreightUsdPerKg } : {}),
    ...(num(w.brokerFeeKzt) ? { brokerFeeKzt: w.brokerFeeKzt } : {}),
    ...(num(w.queueHoursHigh) ? { queueHoursHighOverride: w.queueHoursHigh } : {}),
    ...(num(w.railTerminalUsd) ? { railTerminalUsd: w.railTerminalUsd } : {}),
  };
}

function winnerShelf(shipment: Shipment, whatIf?: Record<string, number | null>): RouteQuote | null {
  try {
    const landed = computeLanded(shipment, whatIfOverridesServer(whatIf));
    return landed.quotes.find((q) => q.isWinner) ?? landed.quotes[0] ?? null;
  } catch {
    return null;
  }
}

function buildContextBlock(
  shipment: Shipment | undefined,
  whatIf: Record<string, number | null> | undefined,
  attachments: AttachmentInfo[],
): string {
  const lines: string[] = [];
  if (shipment) {
    try {
      const landed = computeLanded(shipment, whatIfOverridesServer(whatIf));
      lines.push(
        `Товар: ${landed.catalogRow.nameRu} (${landed.catalogRow.tnved}); происхождение ${shipment.origin}; инкотерм ${shipment.incoterm}.`,
      );
      lines.push(
        `Партия: ${shipment.pieces} ед, ${shipment.chargeableKg} кг` +
          `${shipment.volumeM3 != null ? `, ${shipment.volumeM3} м³` : ""}; ` +
          `стоимость ${shipment.goodsValue} ${shipment.currency}.`,
      );
      const winner = landed.quotes.find((q) => q.isWinner) ?? null;
      if (winner) {
        lines.push(
          `Полка победителя: ${winner.shelfCostPerUnit} ₸ за единицу (маршрут ${winner.routeId}), ` +
            `вердикт «${VERDICT_RU[winner.verdict]}» — ${winner.verdictReasonRu}`,
        );
      } else {
        lines.push("Полка победителя: ни один маршрут не применим к этой партии.");
      }
    } catch {
      lines.push("Расчёт на Столе не собирается — уточни партию.");
    }
  } else {
    lines.push("Расчёт на Столе пуст.");
  }
  for (const f of attachments.slice(0, 5)) {
    const summary =
      (f.summaryRu && f.summaryRu.trim()) || (f.extractedText ?? "").slice(0, 300) || "текста нет";
    // id — на виду: read_document ждёт именно его (или точное имя файла).
    lines.push(`Файл id=${f.id} «${f.filename}» (${f.category}): ${summary}`);
  }
  if (whatIf && Object.values(whatIf).some((v) => v != null)) {
    lines.push(`Что-если (переопределения клиента): ${JSON.stringify(whatIf)}`);
  }
  return lines.join("\n");
}

/** Сообщение БД → сообщение для LLM: инструменты становятся строками user-роли. */
function historyToChatMessage(m: AgentMessage): ChatMessage {
  const content = (m.content ?? "").slice(0, 1500);
  if (m.role === "assistant") return { role: "assistant", content };
  if (m.role === "tool") {
    return { role: "user", content: `[(инструмент ${m.toolName ?? "?"})] ${content}`.slice(0, 1500) };
  }
  return { role: "user", content };
}

async function recentHistory(sessionId: string, take: number): Promise<ChatMessage[]> {
  const rows = await db.agentMessage.findMany({
    where: { sessionId },
    orderBy: { createdAt: "desc" },
    take,
  });
  rows.reverse();
  return rows.map(historyToChatMessage);
}

/* ─────────────────────────── парсер протокола ReAct ─────────────────────────── */

type Decision =
  | { kind: "reply"; text: string }
  | { kind: "tool"; tool: string; args: Record<string, unknown> };

function asReActDecision(raw: string | null): Decision | null {
  if (!raw) return null;
  const parsed = extractJson(raw);
  if (!parsed) return null;
  if (parsed.action === "reply") {
    const text = typeof parsed.text === "string" ? parsed.text.trim() : "";
    if (!text) return null;
    return { kind: "reply", text: text.slice(0, 4000) };
  }
  if (parsed.action === "tool") {
    if (typeof parsed.tool !== "string" || parsed.tool.trim().length === 0) return null;
    const args =
      parsed.args && typeof parsed.args === "object" && !Array.isArray(parsed.args)
        ? (parsed.args as Record<string, unknown>)
        : {};
    return { kind: "tool", tool: parsed.tool.trim(), args };
  }
  return null;
}

/* ─────────────────────────── подсказки следующего вопроса ─────────────────────────── */

function buildSuggestions(events: AgentEvent[], hasShipment: boolean, pending: boolean): string[] {
  if (pending) {
    return [
      "Подтвердить или отклонить правку выше",
      "Что изменится, если подтвердить?",
      "Отклонить и спросить иначе",
    ];
  }
  const used = new Set(
    events.map((e) => e.toolName).filter((t): t is ToolName => typeof t === "string"),
  );
  if (used.has("calculate_landed_cost")) {
    return [
      "А если фрахт подорожает на 20%?",
      "Какой ТН ВЭД мне впишут в декларацию?",
      "Есть ли попутчики на этом маршруте?",
    ];
  }
  if (used.has("read_document")) {
    return ["Посчитай полку по этому счёту", "Что в счёте подозрительного?", "Проверь итог по строкам"];
  }
  if (used.has("find_pool")) {
    return ["Вступить в пул попутчиков", "Сколько м³ свободно в контейнере?", "Как меняется полка в пуле?"];
  }
  if (hasShipment) {
    return ["Посчитай полку для моей партии", "Какая очередь на Конысбаевой?", "Что в архиве обещаний?"];
  }
  return [
    "Посчитай полку: 500 свитеров, 900 кг, Китай",
    "Какая ставка НДС на одежду?",
    "Найди пул попутчиков из Китая",
  ];
}

/* ─────────────────────────── deterministic fallback ─────────────────────────── */

/**
 * Модель молчит/бредит — Жол всё равно отвечает, и если на Стое есть партия,
 * то с НАСТОЯЩИМИ числами движка. Никогда не кидает исключение.
 */
export function fallbackReply(message: string, shipment?: Shipment): string {
  try {
    const m = (message ?? "").toLowerCase();
    if (/привет|здрав/.test(m)) {
      return "Привет, я Жол. Назови партию — товар, количество, вес, цена — и я посчитаю полку по трём коридорам и покажу, где жмёт.";
    }
    if (/очеред|пост/.test(m)) {
      return "Часы на границе — по сообщениям людей. Назови пост (Конысбаева, Капланбек, Хоргос, Достык) — соберу картину. Сеть сейчас молчит, но движок на месте.";
    }
    const wantsShelf = /полк|цен|посчит|считай|марж|себестоим/.test(m);
    if (shipment) {
      const winner = winnerShelf(shipment);
      if (winner) {
        if (wantsShelf) {
          return (
            `Полка победителя ${winner.shelfCostPerUnit} ₸ за единицу (маршрут ${winner.routeId}), ` +
            `вердикт «${VERDICT_RU[winner.verdict]}»: ${winner.verdictReasonRu} ` +
            "Сеть молчит, но движок считает локально."
          );
        }
        return (
          `Движок на месте, модель молчит: полка ${winner.shelfCostPerUnit} ₸ за единицу по маршруту ` +
          `${winner.routeId}, вердикт «${VERDICT_RU[winner.verdict]}». Повтори вопрос — отвечу подробнее.`
        );
      }
    }
    if (wantsShelf) {
      return "Расчёт на Столе пуст — назови товар (свитер, плитка, виноград), партию, вес и цену: посчитаю полку движком. Модель молчит, но цифры будут честные.";
    }
    return "Модель молчит, но я на месте: назови партию (товар, количество, вес, цена) — посчитаю полку движком, без выдумок.";
  } catch {
    return "Модель молчит. Назови партию — посчитаю полку движком.";
  }
}

/* ─────────────────────────── главный ход ─────────────────────────── */

async function saveAssistant(sessionId: string, content: string): Promise<AgentMessage | null> {
  try {
    return await db.agentMessage.create({
      data: { sessionId, role: "assistant", content: content.slice(0, 4000) },
    });
  } catch {
    return null;
  }
}

export async function runAgentTurn(params: AgentTurnParams): Promise<AgentChatResponse> {
  const events: AgentEvent[] = [];
  try {
    events.push({ type: "turn_start", label: "Жол думает", at: at() });

    // История берём ДО вставки нового сообщения — текущий вопрос пойдёт отдельно.
    const history = await recentHistory(params.sessionId, MAX_HISTORY_MESSAGES);
    try {
      await db.agentMessage.create({
        data: {
          sessionId: params.sessionId,
          role: "user",
          content: params.message.slice(0, 4000),
          attachmentIds: JSON.stringify((params.attachments ?? []).map((a) => a.id)),
        },
      });
    } catch {
      // Аудит не записался — ход всё равно состоится; append-only не критичен для ответа.
    }

    const contextBlock = buildContextBlock(
      params.shipment,
      params.whatIf,
      params.attachments ?? [],
    );
    const messages: ChatMessage[] = [
      { role: "system", content: buildSystemPrompt(params.mode) },
      ...history,
      { role: "user", content: `КОНТЕКСТ:\n${contextBlock}\n\nВОПРОС: ${params.message}` },
    ];

    let toolCalls = 0;
    let parseFailures = 0;
    let llmCalls = 0;
    const readCtx = { shipment: params.shipment };

    // Страховка от вечного цикла: 24 вызова модели — разумный потолок хода.
    while (llmCalls < 24) {
      const raw = await chat(messages, { timeoutMs: 30_000 });
      llmCalls += 1;
      const decision = asReActDecision(raw);

      if (!decision) {
        parseFailures += 1;
        if (parseFailures >= 2) {
          const text = fallbackReply(params.message, params.shipment);
          const saved = await saveAssistant(params.sessionId, text);
          events.push({ type: "reply", label: "Ответ", data: { text }, at: at() });
          return {
            ok: true,
            sessionId: params.sessionId,
            reply: text,
            ...(saved ? { messageId: saved.id } : {}),
            events,
            suggestions: buildSuggestions(events, !!params.shipment, false),
          };
        }
        messages.push({ role: "user", content: `[система]: ${CORRECTIVE_JSON}` });
        continue;
      }
      parseFailures = 0;

      if (decision.kind === "reply") {
        const text = decision.text;
        const saved = await saveAssistant(params.sessionId, text);
        events.push({ type: "reply", label: "Ответ", data: { text }, at: at() });
        return {
          ok: true,
          sessionId: params.sessionId,
          reply: text,
          ...(saved ? { messageId: saved.id } : {}),
          events,
          suggestions: buildSuggestions(events, !!params.shipment, false),
        };
      }

      /* ── решение «tool» ── */
      const entry = TOOL_MANIFEST.find((t) => t.name === decision.tool);
      if (!entry) {
        events.push({
          type: "error",
          label: "Неизвестный инструмент",
          data: { message: `неизвестный инструмент «${decision.tool}»` },
          at: at(),
        });
        const names = TOOL_MANIFEST.filter((t) => params.mode === "supervised" || t.readOnly)
          .map((t) => t.name)
          .join(", ");
        messages.push({
          role: "user",
          content: `[система]: инструмент «${decision.tool}» не существует. Доступные: ${names}. ${CORRECTIVE_JSON}`,
        });
        continue;
      }

      if (!entry.readOnly) {
        // Инструмент записи: попытка фиксируется в таймлайне ДО проверки режима —
        // человек видит, что Жол попытался и что ему отказано (или что вышла карточка).
        events.push({
          type: "tool_start",
          toolName: entry.name,
          label: TOOL_LABELS_RU[entry.name],
          at: at(),
        });
        if (params.mode === "readonly") {
          events.push({
            type: "error",
            toolName: entry.name,
            label: "Запись отключена",
            data: { message: "инструменты записи в режиме «только чтение» запрещены" },
            at: at(),
          });
          messages.push({
            role: "user",
            content:
              "[система]: запись отключена — режим «только чтение». Ответь пользователю словами, без правки данных.",
          });
          continue;
        }

        // ПОД НАДЗОРОМ: цикл останавливается, ничего не исполняется.
        let preview;
        try {
          preview = await buildWritePreview(entry.name, decision.args, params.shipment);
        } catch (e) {
          const msg = e instanceof ToolError ? e.message : "не удалось собрать превью правки";
          events.push({
            type: "error",
            toolName: entry.name,
            label: "Правка не собралась",
            data: { message: msg },
            at: at(),
          });
          messages.push({
            role: "user",
            content: `[результат инструмента ${entry.name}]: ошибка — ${msg}. Исправь аргументы или ответь словами.`,
          });
          continue;
        }

        let action: AgentAction;
        try {
          action = await db.agentAction.create({
            data: {
              sessionId: params.sessionId,
              toolName: entry.name,
              argsJson: JSON.stringify(decision.args),
              previewJson: JSON.stringify(preview),
              status: "pending",
            },
          });
        } catch {
          // БД не приняла карточку — честно просим модель ответить словами.
          events.push({
            type: "error",
            toolName: entry.name,
            label: "Карточка не сохранилась",
            data: { message: "не удалось сохранить отложенное действие" },
            at: at(),
          });
          messages.push({
            role: "user",
            content:
              "[система]: подтвердить правку сейчас не получится. Ответь пользователю словами.",
          });
          continue;
        }

        const waitingContent = `Жду подтверждения: ${preview.titleRu}`;
        const waiting = await saveAssistant(params.sessionId, waitingContent);
        if (waiting) {
          try {
            await db.agentAction.update({
              where: { id: action.id },
              data: { messageId: waiting.id },
            });
          } catch {
            // Связь не записалась — карточка всё ещё валидна по id.
          }
        }

        const pendingAction: PendingActionDTO = {
          id: action.id,
          toolName: entry.name,
          titleRu: preview.titleRu,
          descriptionRu: preview.descriptionRu,
          riskLevel: preview.riskLevel,
          diff: preview.diff,
          ...(preview.headlineRu ? { headlineRu: preview.headlineRu } : {}),
          createdAt: action.createdAt.toISOString(),
        };
        events.push({
          type: "permission_request",
          toolName: entry.name,
          label: TOOL_LABELS_RU[entry.name],
          data: pendingAction,
          at: at(),
        });
        return {
          ok: true,
          sessionId: params.sessionId,
          events,
          pendingAction,
          suggestions: buildSuggestions(events, !!params.shipment, true),
        };
      }

      /* ── инструмент чтения ── */
      toolCalls += 1;
      if (toolCalls > MAX_TOOL_CALLS_PER_TURN) {
        // Лимит исчерпан: один финальный обмен, потом — детерминированный ответ.
        messages.push({
          role: "user",
          content:
            `[система]: лимит вызовов инструментов на этом ходу исчерпан (${MAX_TOOL_CALLS_PER_TURN}). ` +
            `Ответь пользователю СЕЙЧАС: {"action":"reply","text":"..."}.`,
        });
        const forcedRaw = await chat(messages, { timeoutMs: 30_000 });
        llmCalls += 1;
        const forced = asReActDecision(forcedRaw);
        const text =
          forced?.kind === "reply" ? forced.text : fallbackReply(params.message, params.shipment);
        const saved = await saveAssistant(params.sessionId, text);
        events.push({ type: "reply", label: "Ответ", data: { text }, at: at() });
        return {
          ok: true,
          sessionId: params.sessionId,
          reply: text,
          ...(saved ? { messageId: saved.id } : {}),
          events,
          suggestions: buildSuggestions(events, !!params.shipment, false),
        };
      }

      events.push({
        type: "tool_start",
        toolName: entry.name,
        label: TOOL_LABELS_RU[entry.name],
        at: at(),
      });
      let result: unknown;
      try {
        result = await runReadTool(entry.name, decision.args, readCtx);
      } catch (e) {
        const msg = e instanceof ToolError ? e.message : "инструмент сломался";
        events.push({
          type: "error",
          toolName: entry.name,
          label: "Ошибка инструмента",
          data: { message: msg },
          at: at(),
        });
        try {
          await db.agentMessage.create({
            data: {
              sessionId: params.sessionId,
              role: "tool",
              content: `ошибка: ${msg}`.slice(0, 2000),
              toolName: entry.name,
              toolArgs: JSON.stringify(decision.args).slice(0, 4000),
              toolResult: JSON.stringify({ error: msg }).slice(0, 8000),
            },
          });
        } catch {
          // аудит не критичен
        }
        messages.push({
          role: "user",
          content: `[результат инструмента ${entry.name}]: ошибка — ${msg}`,
        });
        continue;
      }

      const compact = compactJson(result);
      events.push({
        type: "tool_result",
        toolName: entry.name,
        label: TOOL_LABELS_RU[entry.name],
        data: result,
        at: at(),
      });
      try {
        await db.agentMessage.create({
          data: {
            sessionId: params.sessionId,
            role: "tool",
            content: compact,
            toolName: entry.name,
            toolArgs: JSON.stringify(decision.args).slice(0, 4000),
            toolResult: JSON.stringify(result).slice(0, 8000),
          },
        });
      } catch {
        // аудит не критичен
      }
      messages.push({
        role: "user",
        content: `[результат инструмента ${entry.name}]: ${compact}`,
      });
    }

    // Страховка сработала (24 вызова): отвечаем детерминированно.
    const text = fallbackReply(params.message, params.shipment);
    const saved = await saveAssistant(params.sessionId, text);
    events.push({ type: "reply", label: "Ответ", data: { text }, at: at() });
    return {
      ok: true,
      sessionId: params.sessionId,
      reply: text,
      ...(saved ? { messageId: saved.id } : {}),
      events,
      suggestions: buildSuggestions(events, !!params.shipment, false),
    };
  } catch (e) {
    // Ход никогда не падает: даже при отказе БД — честный fallback.
    console.error("agent turn failed", e);
    try {
      const text = fallbackReply(params.message, params.shipment);
      const saved = await saveAssistant(params.sessionId, text);
      events.push({ type: "reply", label: "Ответ", data: { text }, at: at() });
      return {
        ok: true,
        sessionId: params.sessionId,
        reply: text,
        ...(saved ? { messageId: saved.id } : {}),
        events,
        suggestions: [],
      };
    } catch {
      return {
        ok: false,
        sessionId: params.sessionId,
        events,
        error: "Жол споткнулся — повтори вопрос",
      };
    }
  }
}

/* ─────────────────────────── продолжение после решения ─────────────────────────── */

async function decisionContinuation(
  action: AgentAction,
  systemText: string,
  contextUserText: string,
  fallbackText: string,
): Promise<{ text: string; messageId?: string }> {
  let text = fallbackText;
  try {
    const history = await recentHistory(action.sessionId, 6);
    const raw = await chat(
      [
        { role: "system", content: systemText },
        ...history,
        { role: "user", content: contextUserText.slice(0, 3000) },
      ],
      { timeoutMs: 30_000 },
    );
    if (raw && raw.trim().length > 0) text = raw.trim().slice(0, 2000);
  } catch {
    // фолбэк-текст уже стоит
  }
  const saved = await saveAssistant(action.sessionId, text);
  return { text, ...(saved ? { messageId: saved.id } : {}) };
}

/**
 * Человек ответил на карточку подтверждения. approve → исполнение +
 * короткая реплика с числом «после»; deny → ничего не трогаем, признаём отказ.
 * Возвращает ActionDecisionResponse; patchResult — только для update_shipment.
 */
export async function continueAfterDecision(
  action: AgentAction,
  approved: boolean,
): Promise<DecisionOutcome> {
  const events: AgentEvent[] = [];
  const preview = safeParseJson(action.previewJson);
  const toolName = action.toolName as ToolName;
  try {
    if (!approved) {
      await db.agentAction.update({ where: { id: action.id }, data: { status: "denied" } });
      events.push({
        type: "permission_denied",
        toolName,
        label: "Правка отклонена",
        at: at(),
      });
      const reply = await decisionContinuation(
        action,
        "Пользователь ОТКЛОНИЛ правку. Кратко признай: ничего не изменилось, данные те же. 1–2 предложения по-русски, без канцелярита.",
        `Действие: ${action.toolName}. Карточка: ${compactJson(preview, 600)}`,
        "Хорошо, ничего не меняю. Скажи, что подправить — соберу новую правку.",
      );
      return {
        ok: true,
        status: "denied",
        executed: false,
        reply: reply.text,
        events,
        ...(reply.messageId ? { messageId: reply.messageId } : {}),
      };
    }

    await db.agentAction.update({ where: { id: action.id }, data: { status: "approved" } });
    events.push({
      type: "permission_granted",
      toolName,
      label: "Правка подтверждена",
      at: at(),
    });

    let executed: ExecutedAction;
    try {
      executed = await executeAction(action);
      await db.agentAction.update({
        where: { id: action.id },
        data: {
          status: "executed",
          executedAt: new Date(),
          resultJson: JSON.stringify(executed).slice(0, 8000),
        },
      });
      events.push({
        type: "write_executed",
        toolName,
        label: "Правка применена",
        data: { summaryRu: executed.summaryRu },
        at: at(),
      });
      try {
        await db.agentMessage.create({
          data: {
            sessionId: action.sessionId,
            role: "tool",
            content: compactJson(executed),
            toolName: action.toolName,
            toolArgs: action.argsJson.slice(0, 4000),
            toolResult: JSON.stringify(executed).slice(0, 8000),
          },
        });
      } catch {
        // аудит не критичен
      }
    } catch (e) {
      const msg = e instanceof ToolError ? e.message : "действие не выполнилось";
      try {
        await db.agentAction.update({
          where: { id: action.id },
          data: { status: "failed", resultJson: JSON.stringify({ error: msg }).slice(0, 4000) },
        });
      } catch {
        // статус уже не важен — главное не соврать человеку
      }
      events.push({
        type: "error",
        toolName,
        label: "Правка не применилась",
        data: { message: msg },
        at: at(),
      });
      const reply = await decisionContinuation(
        action,
        "Правку не удалось применить — техническая ошибка. Скажи об этом коротко и спокойно, без подробностей.",
        `Действие: ${action.toolName}.`,
        "Не получилось применить правку — техническая заминка. Попробуем ещё раз?",
      );
      return {
        ok: true,
        status: "approved",
        executed: false,
        reply: reply.text,
        events,
        error: msg,
        ...(reply.messageId ? { messageId: reply.messageId } : {}),
      };
    }

    const headline =
      typeof executed.headlineRu === "string"
        ? executed.headlineRu
        : typeof preview.headlineRu === "string"
          ? preview.headlineRu
          : undefined;
    const reply = await decisionContinuation(
      action,
      "Пользователь подтвердил правку. Кратко подтверди, что сделано, с числом «после» из результата. 1–2 предложения, по-русски, без канцелярита.",
      `Действие: ${action.toolName}. Результат: ${compactJson(executed, 800)}`,
      `Готово: ${headline ?? executed.summaryRu}`,
    );
    const patchResult = executed.patchResult as ShipmentPatchResult | undefined;
    return {
      ok: true,
      status: "approved",
      executed: true,
      ...(patchResult ? { patchResult } : {}),
      reply: reply.text,
      events,
      ...(reply.messageId ? { messageId: reply.messageId } : {}),
    };
  } catch (e) {
    console.error("continueAfterDecision failed", e);
    return {
      ok: false,
      status: approved ? "approved" : "denied",
      executed: false,
      events,
      error: "не удалось завершить действие — попробуй ещё раз",
    };
  }
}

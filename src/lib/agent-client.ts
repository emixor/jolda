/**
 * Чистые помощники агентской консоли Жол — без React и без сети.
 * Логика таймлайна хода, санитайз патча, запись голоса, восстановление
 * истории живут здесь, чтобы тесты били по логике, а не по разметке.
 *
 * Правило консоли: серверу доверяем, но перепроверяем. Патч, который
 * применяем к Столу после «Подтвердить», проходит клиентский whitelist
 * второй раз — даже если сервер скомпрометирован, в стор попадут только
 * 11 допустимых полей с честными типами.
 */
import type { AgentEvent, RiskLevel, ToolName } from "@/lib/agent/types";
import type { Shipment, Incoterm, OriginCertState, PostId } from "@/engine/types";
import type { AgentCopy } from "@/copy/agent";

/* ────────────────── Ключи и константы ────────────────── */

/**
 * Ключи localStorage и имя кастомного события — константы уровня модуля:
 * случайный rename молча разорвёт сохранённые режимы/сессии и контракт
 * межвкладочного «спроси Жола». Тест фиксирует строки намертво.
 */
export const AGENT_MODE_STORAGE_KEY = "jolda-agent-mode";
export const AGENT_SESSION_STORAGE_KEY = "jolda-agent-session";
export const AGENT_ASK_EVENT = "jolda:ask";
/** Сколько файлов уходит с одним вопросом (сервер тоже режет по 5). */
export const MAX_ATTACHMENTS = 5;
/** Запись короче 800 мс — это случайное касание микрофона, не голосовое. */
export const MIN_VOICE_MS = 800;

/** Контракт события «jolda:ask» — другая вкладка просит Жола о чём-то. */
export interface JoldaAskDetail {
  question?: string;
  attachmentIds?: string[];
}

/** Новая сессия: сервер требует 8–64 символа [a-zA-Z0-9-_]. */
export function newSessionId(): string {
  return `jolda-ui-${crypto.randomUUID()}`;
}

/* ────────────────── Группировка событий хода ────────────────── */

/** Тип строки таймлайна — по нему UI выбирает иконку. */
export type StepKind =
  | "tool" // агент взял инструмент
  | "result" // инструмент ответил (строка — короткий снимок)
  | "permission" // запись ждёт подтверждения
  | "granted" // человек подтвердил
  | "denied" // человек отклонил
  | "executed" // правка применена
  | "error"; // ошибка

export interface TurnStep {
  kind: StepKind;
  toolName?: ToolName;
  /** Текст строки таймлайна (уже локализованный или снимок результата). */
  label: string;
  /** Снимок результата инструмента ≤120 символов — для kind=result. */
  snippet?: string;
  /** Исходное событие: таймлайн берёт подпись через formatEventLabel. */
  event: AgentEvent;
}

/** Свернутый ход: что Жол делал + что сказал. */
export interface TurnModel {
  reply: string | null;
  steps: TurnStep[];
  /** В ходе была карточка подтверждения. */
  permission: boolean;
}

/** Текст события reply: сервер кладёт ответ в data.text. */
function replyText(ev: AgentEvent): string | null {
  const d = ev.data as { text?: unknown } | null | undefined;
  if (d && typeof d === "object" && typeof d.text === "string" && d.text.trim().length > 0) {
    return d.text;
  }
  return null;
}

/**
 * Плоский список событий → ходы. turn_start начинает новый ход; события
 * до первого turn_start (продолжение после решения по карточке) попадают
 * в ведущий ход. Пара tool_start/tool_result не склеивается: аудит-трейл
 * показывает и «взял», и «ответил» — по одной строке на каждое.
 */
export function groupTurns(events: readonly AgentEvent[]): TurnModel[] {
  const turns: TurnModel[] = [];
  let current: TurnModel | null = null;
  const ensure = (): TurnModel => {
    if (current === null) {
      current = { reply: null, steps: [], permission: false };
      turns.push(current);
    }
    return current;
  };
  for (const ev of events) {
    if (ev.type === "turn_start") {
      current = { reply: null, steps: [], permission: false };
      turns.push(current);
      continue;
    }
    const turn = ensure();
    switch (ev.type) {
      case "reply":
        turn.reply = replyText(ev);
        break;
      case "tool_start":
        turn.steps.push({
          kind: "tool",
          toolName: ev.toolName,
          label: ev.label ?? "",
          event: ev,
        });
        break;
      case "tool_result":
        turn.steps.push({
          kind: "result",
          toolName: ev.toolName,
          label: ev.label ?? "",
          snippet: resultSnippet(ev.data),
          event: ev,
        });
        break;
      case "permission_request":
        turn.steps.push({
          kind: "permission",
          toolName: ev.toolName,
          label: ev.label ?? "",
          event: ev,
        });
        turn.permission = true;
        break;
      case "permission_granted":
        turn.steps.push({ kind: "granted", toolName: ev.toolName, label: ev.label ?? "", event: ev });
        break;
      case "permission_denied":
        turn.steps.push({ kind: "denied", toolName: ev.toolName, label: ev.label ?? "", event: ev });
        break;
      case "write_executed":
        turn.steps.push({ kind: "executed", toolName: ev.toolName, label: ev.label ?? "", event: ev });
        break;
      case "error":
        turn.steps.push({ kind: "error", toolName: ev.toolName, label: ev.label ?? "", event: ev });
        break;
    }
  }
  return turns;
}

/* ────────────────── Снимок результата инструмента ────────────────── */

const SNIPPET_MAX = 120;

function clip(text: string, max: number): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  return `${t.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * Строка похожа на JSON? Обрезанный compactJson с «…» на конце — тоже:
 * такой снимок нельзя показывать пользователю сырым — это техжаргон.
 */
function looksLikeJson(s: string): boolean {
  const t = s.trimStart();
  return t.startsWith("{") || t.startsWith("[");
}

/** Спасаем человекочитаемое из обрезанного JSON: первый "text"/"answer"/"name". */
function salvageFromTruncatedJson(s: string): string {
  const m = s.match(/"(?:text|answer|noteRu|summaryRu|message)"\s*:\s*"((?:[^"\\]|\\.){8,}?)"/);
  if (m) return m[1].replace(/\\n/g, " ").replace(/\\"/g, '"');
  const name = s.match(/"name"\s*:\s*"((?:[^"\\]|\\.){5,}?)"/);
  if (name) return name[1];
  return "";
}

/**
 * Короткая подпись результата для таймлайна (≤120 символов, без разметки).
 * Известные формы инструментов переводим в человеческую строку. Сырой JSON
 * в чате — запрещённый приём: жюри видит интерфейс, а не логи сервера.
 */
export function resultSnippet(data: unknown, max = SNIPPET_MAX): string {
  if (data == null) return "";
  if (typeof data === "string") {
    if (!looksLikeJson(data)) return clip(data, max);
    // строка-JSON: пробуем распарсить как объект, обрезанный — спасти имя/текст
    try {
      return resultSnippet(JSON.parse(data), max);
    } catch {
      const saved = salvageFromTruncatedJson(data);
      return saved ? clip(saved, max) : "";
    }
  }
  if (typeof data === "object") {
    const d = data as Record<string, unknown>;
    // Полка + вердикт — самая важная пара цифр всего приложения.
    if (typeof d.shelfCostPerUnit === "number" && typeof d.verdictRu === "string" && d.verdictRu) {
      return clip(`полка ${d.shelfCostPerUnit} ₸ · ${d.verdictRu}`, max);
    }
    // Веб-поиск: «запрос»: первый источник — человекочитаемо и с датой
    if (Array.isArray(d.results) && d.results.length > 0) {
      const first = d.results[0] as { name?: string; host_name?: string; date?: string };
      const query = typeof d.query === "string" ? d.query : "";
      const head = first?.name ?? first?.host_name ?? "";
      if (head) return clip(`${query ? `«${query}»: ` : ""}${head}${first?.date ? ` (${first.date})` : ""}`, max);
    }
    for (const key of ["answer", "noteRu", "summaryRu", "message", "text"]) {
      const v = d[key];
      if (typeof v === "string" && v.trim().length > 0) return clip(v, max);
    }
    if (Array.isArray(d.lines) && typeof d.lines[0] === "string" && d.lines[0].trim()) {
      return clip(d.lines[0], max);
    }
    if (Array.isArray(d.files) && d.files.length > 0) {
      const f = d.files[0] as { filename?: string };
      if (f?.filename) return clip(`${f.filename} и ещё ${(d.files as unknown[]).length - 1}…`, max);
    }
    // Ничего узнаваемого — нейтральная подпись вместо сырого JSON
    return "";
  }
  return clip(String(data), max);
}

/* ────────────────── Локализованные подписи событий ────────────────── */

/**
 * Текст строки таймлайна для события. Подписи инструментов берём из копи
 * (три языка); подпись ошибки — от сервера (они предметные, «Запись
 * отключена»), локальная — только запасная.
 */
export function formatEventLabel(event: AgentEvent, copy: AgentCopy): string {
  const toolLabel = (name: ToolName | undefined): string | undefined =>
    name != null ? copy.toolLabels[name] : undefined;
  switch (event.type) {
    case "turn_start":
      return copy.eventThinking;
    case "reply":
      return copy.eventAnswer;
    case "tool_start":
      return toolLabel(event.toolName) ?? event.label ?? copy.eventTool;
    case "tool_result": {
      const snippet = resultSnippet(event.data);
      if (snippet) return snippet;
      return toolLabel(event.toolName) ?? event.label ?? copy.eventTool;
    }
    case "permission_request":
      return copy.eventPermission;
    case "permission_granted":
      return copy.eventGranted;
    case "permission_denied":
      return copy.eventDenied;
    case "write_executed":
      return copy.eventExecuted;
    case "error":
      return event.label ?? copy.eventError;
  }
}

/** Чип риска карточки: подпись + тон (хорошо/шафран/риск) — цвет решает UI. */
export type RiskTone = "good" | "saffron" | "risk";

export function riskChip(
  risk: RiskLevel | undefined,
  copy: AgentCopy,
): { label: string; tone: RiskTone } {
  switch (risk) {
    case "low":
      return { label: copy.riskLow, tone: "good" };
    case "high":
      return { label: copy.riskHigh, tone: "risk" };
    default:
      return { label: copy.riskMedium, tone: "saffron" };
  }
}

/* ────────────────── Санитайз патча (двойная проверка) ────────────────── */

type Patch = Partial<Shipment>;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function inRange(v: number, min: number, max: number): boolean {
  return v >= min && v <= max;
}

/**
 * Клиентский whitelist патча — зеркало серверного UPDATE_FIELDS
 * (src/lib/agent/tools.ts): те же 11 полей, те же типы и диапазоны,
 * null только там, где поле обнуляемо. Всё остальное — включая
 * storyId, catalogRowId и __proto__ — молча выбрасывается: стор Стола
 * свят, и сервер не бывает «почти прав».
 */
export function sanitizePatchForClient(patch: unknown): Patch {
  if (patch == null || typeof patch !== "object" || Array.isArray(patch)) return {};
  const input = patch as Record<string, unknown>;
  const has = (k: string) => Object.prototype.hasOwnProperty.call(input, k);
  const out: Record<string, unknown> = {};

  // Числа без null.
  if (has("targetMarginPct") && isFiniteNumber(input.targetMarginPct)) {
    if (inRange(input.targetMarginPct, 0, 90)) out.targetMarginPct = input.targetMarginPct;
  }
  if (has("pieces") && isFiniteNumber(input.pieces)) {
    if (Number.isInteger(input.pieces) && inRange(input.pieces, 1, 100_000)) {
      out.pieces = input.pieces;
    }
  }
  if (has("chargeableKg") && isFiniteNumber(input.chargeableKg)) {
    if (inRange(input.chargeableKg, 1, 100_000)) out.chargeableKg = input.chargeableKg;
  }
  if (has("goodsValue") && isFiniteNumber(input.goodsValue)) {
    if (inRange(input.goodsValue, 0.01, 1_000_000_000)) out.goodsValue = input.goodsValue;
  }
  if (has("unitPrice") && isFiniteNumber(input.unitPrice)) {
    if (inRange(input.unitPrice, 0, 1_000_000_000)) out.unitPrice = input.unitPrice;
  }

  // Обнуляемые числа: null допустим, число — в диапазоне.
  if (has("bazaarCeiling")) {
    if (input.bazaarCeiling === null) out.bazaarCeiling = null;
    else if (isFiniteNumber(input.bazaarCeiling) && inRange(input.bazaarCeiling, 0, 100_000_000)) {
      out.bazaarCeiling = input.bazaarCeiling;
    }
  }
  if (has("volumeM3")) {
    if (input.volumeM3 === null) out.volumeM3 = null;
    else if (isFiniteNumber(input.volumeM3) && inRange(input.volumeM3, 0.01, 10_000)) {
      out.volumeM3 = input.volumeM3;
    }
  }

  // Перечисления.
  if (has("incoterm")) {
    const v = input.incoterm;
    if (v === "EXW" || v === "FCA" || v === "DAP") out.incoterm = v as Incoterm;
  }
  if (has("originCertState")) {
    const v = input.originCertState;
    if (v === "none" || v === "promised" || v === "verified") {
      out.originCertState = v as OriginCertState;
    }
  }
  if (has("insuranceOn") && typeof input.insuranceOn === "boolean") {
    out.insuranceOn = input.insuranceOn;
  }
  // Зеркало сервера: узбекские посты или null — других правка партии не делает.
  if (has("uzPostId")) {
    const v = input.uzPostId;
    if (v === null || v === "konysbayeva" || v === "kaplanbek") out.uzPostId = v as PostId | null;
  }

  return out as Patch;
}

/* ────────────────── Запись голоса ────────────────── */

export interface RecorderMime {
  mimeType: string;
  ext: string;
}

/**
 * Кандидаты MediaRecorder в порядке приоритета (Chrome → webm/opus,
 * Safari → mp4). Расширение — по КОНТЕЙНЕРУ, а не по кодеку: живой ASR
 * читает только WAV и WebM («only WAV and WebM are supported» — его
 * честный 400-й). А чтобы webm-запись не ушла в ВИДЕО-конвейер,
 * categoryFor смотрит на MIME: audio/webm — это аудио.
 */
export const RECORDER_MIME_CANDIDATES: readonly RecorderMime[] = [
  { mimeType: "audio/webm;codecs=opus", ext: "webm" },
  { mimeType: "audio/webm", ext: "webm" },
  { mimeType: "audio/mp4", ext: "m4a" },
];

function defaultIsSupported(mime: string): boolean {
  return (
    typeof MediaRecorder !== "undefined" &&
    typeof MediaRecorder.isTypeSupported === "function" &&
    MediaRecorder.isTypeSupported(mime)
  );
}

/** Первый поддерживаемый MIME или null (микрофона/кодека нет — UI прячет кнопку). */
export function pickRecorderMime(
  isSupported: (mime: string) => boolean = defaultIsSupported,
): RecorderMime | null {
  for (const c of RECORDER_MIME_CANDIDATES) {
    if (isSupported(c.mimeType)) return { ...c };
  }
  return null;
}

/** Имя голосового файла: voice-<timestamp>.<ext> — сортируется, читается, без user-id. */
export function voiceFilename(ext: string, now: number = Date.now()): string {
  const safe = ext.toLowerCase().replace(/[^a-z0-9]/g, "");
  // Пустое расширение — webm: конайнер, который ASR гарантированно читает.
  return `voice-${now}.${safe.length > 0 ? safe : "webm"}`;
}

/* ────────────────── Вложения ────────────────── */

/** id файлов из чипов: уникальные, в порядке чипов, не больше лимита. */
export function fileIdsFromChips(files: ReadonlyArray<{ id: unknown }>): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (f == null || typeof f.id !== "string") continue;
    if (!out.includes(f.id)) out.push(f.id);
    if (out.length >= MAX_ATTACHMENTS) break;
  }
  return out;
}

/** Помещается ли ещё один чип (лимит — защита и UI, и сервера). */
export function canAddAttachment(count: number, max: number = MAX_ATTACHMENTS): boolean {
  return count < max;
}

/* ────────────────── Восстановление истории сессии ────────────────── */

export interface SessionRow {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  toolName?: string;
  createdAt: string;
}

export interface HistoryTurn {
  role: "user" | "assistant";
  text: string | null;
  events: AgentEvent[];
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/**
 * Строки сессии → ходы чата. Строки-инструменты (role=tool) — это снимки
 * результатов: цепляем их таймлайном к СЛЕДУЮЩЕЙ реплике ассистента
 * (сервер пишет их до ответа), а если реплики нет — отдельный ход из
 * одних шагов: честный аудит без текста.
 */
export function historyToMessages(rows: readonly SessionRow[]): HistoryTurn[] {
  const out: HistoryTurn[] = [];
  let steps: AgentEvent[] = [];
  const flushSteps = () => {
    if (steps.length > 0) {
      out.push({ role: "assistant", text: null, events: steps });
      steps = [];
    }
  };
  for (const row of rows) {
    if (row.role === "user") {
      flushSteps();
      out.push({ role: "user", text: row.content, events: [] });
    } else if (row.role === "tool") {
      // Строки-ошибки («ошибка: …») — красным значком, не серым результатом:
      // восстановленная история обязана выглядеть так же честно, как живая.
      const isErr = row.content.trimStart().toLowerCase().startsWith("ошибка");
      const stripped = row.content.replace(/^\s*ошибка:?\s*/i, "");
      steps.push({
        type: isErr ? "error" : "tool_result",
        toolName: row.toolName as ToolName | undefined,
        label: isErr ? stripped : row.toolName,
        data: isErr ? { message: stripped } : safeJsonParse(row.content),
        at: row.createdAt,
      });
    } else {
      out.push({ role: "assistant", text: row.content, events: steps });
      steps = [];
    }
  }
  flushSteps();
  return out;
}

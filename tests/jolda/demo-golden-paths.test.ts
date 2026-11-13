/**
 * Золотые пути живой демонастрации (уровень обработчиков, без браузера):
 * сквозные цепочки «загрузка → Жол → движок», какие покажем жюри.
 *
 *  1. txt-счёт → конвейер файлов (резюме через модель-мок) → список файлов
 *     → ход Жола в readonly: инструмент расчёта полки → числа РОВНО те,
 *     что даёт computeLanded (гарантия «цифры не дрейфуют от движка»);
 *  2. supervised «Поставь маржу 35%» → карточка подтверждения → approve
 *     через /api/agent/actions/[id] → патч с whitelist-полями и полкой
 *     «после» от движка → история сессии содержит tool-строку аудита;
 *  3. /api/facts засеивает 40 фактов → get_verified_facts отдаёт строки
 *     с источником и датой («не где-то слышал»);
 *  4. MCP: манифест 11, настоящий расчёт полки (крест-проверка движком),
 *     запись через MCP запрещена (-32000);
 *  5. PDF-счёт «JOLDA INVOICE 42» → detail → invoiceTextFromUpload →
 *     parseInvoice движком: строки, итоги, категории.
 *
 * Изоляция: общая база api-tests.db, свой force-reset в beforeAll,
 * свои времянки для JOLDA_UPLOADS_DIR. Модель — скрипты: helpers/agent-mocks,
 * impl-маршрутизатор различает резюме файла, подтверждение правки и ходы.
 */
process.env.DATABASE_URL = "file:/home/z/my-project/db/api-tests.db";

import "./helpers/agent-test-env";
import "./helpers/agent-mocks";

import { beforeAll, describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { chatMock, replyCall, resetMocks, toolCall } from "./helpers/agent-mocks";
import { wipeAgentTables } from "./helpers/agent-test-env";
import { computeLanded, getStory, parseInvoice, storyToShipment } from "@/engine";
import { invoiceTextFromUpload } from "@/lib/docs-client";
import type { Shipment } from "@/engine/types";

process.env.JOLDA_UPLOADS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jolda-demo-uploads-"));

const TEST_DB = process.env.DATABASE_URL;
const ROOT = path.resolve(import.meta.dir, "../..");

const R = {
  upload: {} as typeof import("@/app/api/files/upload/route"),
  list: {} as typeof import("@/app/api/files/route"),
  detail: {} as typeof import("@/app/api/files/[id]/route"),
  chat: {} as typeof import("@/app/api/agent/chat/route"),
  actions: {} as typeof import("@/app/api/agent/actions/[id]/route"),
  session: {} as typeof import("@/app/api/agent/session/[id]/route"),
  mcp: {} as typeof import("@/app/api/mcp/route"),
  facts: {} as typeof import("@/app/api/facts/route"),
};

/* ─────────────────── Модель: маршрутизатор по вызовам ─────────────────── */

const DEMO_SUMMARY = "Резюме: счёт фабрики на 500 свитеров, итог 20 000 юаней за партию.";
const queue: (string | null)[] = [];

/** Очередь ответов модели на ходы Жола (инструмент + финальная реплика). */
function turns(...items: (string | null)[]): void {
  queue.length = 0;
  for (const it of items) queue.push(it);
}

beforeAll(async () => {
  execSync("bunx prisma db push --force-reset --skip-generate", {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: TEST_DB },
    stdio: "pipe",
  });

  R.upload = await import("@/app/api/files/upload/route");
  R.list = await import("@/app/api/files/route");
  R.detail = await import("@/app/api/files/[id]/route");
  R.chat = await import("@/app/api/agent/chat/route");
  R.actions = await import("@/app/api/agent/actions/[id]/route");
  R.session = await import("@/app/api/agent/session/[id]/route");
  R.mcp = await import("@/app/api/mcp/route");
  R.facts = await import("@/app/api/facts/route");

  await wipeAgentTables();
  resetMocks();

  // Один маршрутизатор на все вызовы модели в этом файле:
  // резюме файла (конвейер), подтверждение правки (продолжение хода)
  // и обычные ходы — из очереди.
  chatMock.impl = async (messages) => {
    const last = messages[messages.length - 1]?.content ?? "";
    const system = messages[0]?.content ?? "";
    if (last.includes("Сделай краткое резюме файла")) return DEMO_SUMMARY;
    if (system.includes("Пользователь подтвердил правку")) {
      return "Готово: маржа 35%, полку пересчитала.";
    }
    if (system.includes("Пользователь ОТКЛОНИЛ правку")) {
      return "Хорошо, ничего не меняю.";
    }
    return queue.shift() ?? null;
  };
});

/* ─────────────────── Хелперы запросов ─────────────────── */

let ipSeq = 1;
function nextIp(): string {
  return `198.51.100.${(ipSeq++ % 250) + 1}`;
}

function postReq(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", "x-forwarded-for": nextIp() },
  });
}

function getReq(url: string): NextRequest {
  return new NextRequest(url, { method: "GET" });
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

function uploadReq(filename: string, data: Uint8Array, type: string): NextRequest {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(data)], filename, { type }));
  return new NextRequest("http://localhost/api/files/upload", {
    method: "POST",
    body: form,
    headers: { "x-forwarded-for": nextIp() },
  });
}

async function upload(filename: string, data: Uint8Array | string, type = ""): Promise<Record<string, unknown>> {
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  const res = await R.upload.POST(uploadReq(filename, bytes, type));
  return (await json(res)) as Record<string, unknown>;
}

function fileOf(body: Record<string, unknown>): Record<string, unknown> {
  return body.file as Record<string, unknown>;
}

async function chatTurn(
  sessionId: string,
  message: string,
  mode: "readonly" | "supervised",
  extra: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const res = await R.chat.POST(
    postReq("http://localhost/api/agent/chat", { sessionId, message, mode, ...extra }),
  );
  expect(res.status).toBe(200);
  return json(res);
}

function deskShipment(): Shipment {
  return storyToShipment(getStory("hoodies")!);
}

function toolEvent(data: Record<string, unknown>, toolName: string): Record<string, unknown> {
  const events = data.events as Array<Record<string, unknown>>;
  const hit = events.find(
    (e) => e.type === "tool_result" && e.toolName === toolName,
  );
  expect(hit).toBeDefined();
  return (hit!.data as Record<string, unknown>) ?? {};
}

/** Минимальный многострочный PDF (рецепт files-pipeline, ASCII-текст). */
function buildPdfMulti(lines: string[]): Buffer {
  const parts = lines.map((l, i) => `BT /F1 12 Tf 72 ${720 - i * 24} Td (${l}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${parts.length} >>\nstream\n${parts}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/* ─────────────────── 1. файл → Жол → полка движком ─────────────────── */

describe("demo: золотые пути", () => {
  test("1. txt-счёт → конвейер → Жол в readonly считает полку движком", async () => {
    // Загрузка: конвейер извлекает текст, резюме пишет модель (мок-маршрутизатор)
    const up = await upload(
      "schet-svitery.txt",
      "Счёт от фабрики: 500 свитеров по 40 юаней за штуку, 900 кг, Иу — Шымкент. Итого 20 000 юаней.",
      "text/plain",
    );
    expect(up.ok).toBe(true);
    const file = fileOf(up);
    expect(file.status).toBe("ready");
    expect(file.category).toBe("text");
    expect(file.summaryRu).toBe(DEMO_SUMMARY); // summarizeRu → мокнутый chat

    // Список файлов видит загрузку
    const list = await json(await R.list.GET());
    expect(list.ok).toBe(true);
    const files = list.files as Array<Record<string, unknown>>;
    expect(files.some((f) => f.id === file.id && f.filename === "schet-svitery.txt")).toBe(true);

    // Ход Жола: инструмент расчёта полки, числа от движка
    turns(
      toolCall("calculate_landed_cost", {
        description: "свитер хлопок",
        pieces: 500,
        chargeableKg: 900,
        goodsValue: 20000,
        currency: "CNY",
      }),
      replyCall("Полку посчитала движком — цифры в карточке инструмента."),
    );
    const data = await chatTurn(
      "demo-gold-01",
      "Посчитай полку для 500 свитеров по 40 юаней 900 кг Китай",
      "readonly",
      { shipment: deskShipment() },
    );
    expect(data.ok).toBe(true);
    expect(data.reply).toBe("Полку посчитала движком — цифры в карточке инструмента.");

    const toolData = toolEvent(data, "calculate_landed_cost") as {
      shelfCostPerUnit: number;
      catalogRow: { id: string };
    };
    expect(toolData.shelfCostPerUnit).toBeGreaterThan(0);
    expect(toolData.catalogRow.id).toBe("hoodie");

    // Крест-проверка движком: инструмент собрал ту же партию, что и мы,
    // и полка победителя совпала до единицы — дрейфа нет.
    const base = deskShipment();
    const mirror: Shipment = {
      ...base,
      description: "свитер хлопок",
      origin: "CN",
      catalogRowId: "hoodie",
      pieces: 500,
      chargeableKg: 900,
      volumeM3: null,
      goodsValue: 20000,
      currency: "CNY",
      unitPrice: undefined,
      incoterm: base.incoterm,
    };
    const winner = computeLanded(mirror).quotes.find((q) => q.isWinner)!;
    expect(winner.shelfCostPerUnit).toBeGreaterThan(0);
    expect(toolData.shelfCostPerUnit).toBe(winner.shelfCostPerUnit);
  });

  /* ─────────────────── 2. supervised: маржа 35% ─────────────────── */

  test("2. «Поставь маржу 35%»: карточка → approve → патч с числами движка", async () => {
    turns(toolCall("update_shipment", { fields: { targetMarginPct: 35 } }));
    const data = await chatTurn("demo-gold-02", "Поставь маржу 35%", "supervised", {
      shipment: deskShipment(),
    });
    expect(data.ok).toBe(true);
    const pending = data.pendingAction as { id: string; toolName: string; diff: Array<{ field: string; from: string; to: string }> } | undefined;
    expect(pending).toBeDefined();
    expect(pending!.toolName).toBe("update_shipment");
    const marginDiff = pending!.diff.find((d) => d.field === "targetMarginPct")!;
    expect(marginDiff.from).toBe("25");
    expect(marginDiff.to).toBe("35");

    // Подтверждение человеком через отдельную дверь
    const res = await R.actions.POST(
      postReq(`http://localhost/api/agent/actions/${pending!.id}`, {
        approved: true,
        sessionId: "demo-gold-02",
      }),
      { params: Promise.resolve({ id: pending!.id }) },
    );
    expect(res.status).toBe(200);
    const decision = await json(res);
    expect(decision.status).toBe("approved");
    expect(decision.executed).toBe(true);
    expect(decision.reply).toBe("Готово: маржа 35%, полку пересчитала.");

    const patchResult = decision.patchResult as {
      patch: Record<string, unknown>;
      shelfAfterKzt: number;
    };
    expect(patchResult.patch.targetMarginPct).toBe(35);
    expect(patchResult.shelfAfterKzt).toBeGreaterThan(0);

    // Полка «после» — от движка, до единицы
    const after = computeLanded({ ...deskShipment(), targetMarginPct: 35 });
    const winnerAfter = after.quotes.find((q) => q.isWinner)!;
    expect(patchResult.shelfAfterKzt).toBe(winnerAfter.shelfCostPerUnit);

    // История сессии: полный аудит — вопрос, ожидание, tool-строка, реплика.
    // Сессионное лицо НЕ отдаёт toolResult наружу (только id/role/content/
    // toolName) — числа «после» живут в content как компактный JSON.
    const hist = await json(
      await R.session.GET(getReq("http://localhost/api/agent/session/demo-gold-02"), {
        params: Promise.resolve({ id: "demo-gold-02" }),
      }),
    );
    expect(hist.ok).toBe(true);
    const messages = hist.messages as Array<{
      id: string;
      role: string;
      content: string;
      toolName?: string;
      createdAt: string;
    }>;
    expect(messages.map((m) => m.role)).toContain("tool");
    const toolRow = messages.find((m) => m.role === "tool" && m.toolName === "update_shipment");
    expect(toolRow).toBeDefined();
    const executed = JSON.parse(toolRow!.content) as {
      patchResult?: { patch?: Record<string, unknown> };
      patch?: Record<string, unknown>;
    };
    const patch = executed.patchResult?.patch ?? executed.patch;
    expect((patch as Record<string, unknown>).targetMarginPct).toBe(35);
    expect(messages.some((m) => m.role === "user" && m.content.includes("маржу 35"))).toBe(true);
    const last = messages[messages.length - 1];
    expect(last.role).toBe("assistant");
    expect(last.content).toContain("маржа 35%");
  });

  /* ─────────────────── 3. факты ─────────────────── */

  test("3. факты: 40 штук с источниками, инструмент отдаёт строки реестра", async () => {
    const factsRes = await json(await R.facts.GET(getReq("http://localhost/api/facts")));
    expect(factsRes.ok).toBe(true);
    expect(factsRes.source).toBe("db");
    expect((factsRes.facts as unknown[]).length).toBe(40);

    turns(
      toolCall("get_verified_facts", {}),
      replyCall("Сверилась с реестром: сорок фактов с источниками."),
    );
    const data = await chatTurn("demo-gold-03", "Какие ставки проверены?", "readonly");
    expect(data.ok).toBe(true);

    const toolData = toolEvent(data, "get_verified_facts") as {
      source: string;
      count: number;
      lines: string[];
    };
    expect(toolData.source).toBe("db");
    expect(toolData.count).toBe(40);
    expect(toolData.lines.length).toBe(40);
    // строка с источником: «Курс ...»: 512 — источник: НБК РК, проверено 2026-11-09
    expect(toolData.lines[0]).toMatch(/^«[^»]+»: .+ — источник: .+, проверено \d{4}-\d{2}-\d{2}$/);
  });

  /* ─────────────────── 4. MCP ─────────────────── */

  test("4. MCP: 11 инструментов, настоящий расчёт, запись запрещена", async () => {
    const list = await json(
      await R.mcp.POST(
        postReq("http://localhost/api/mcp", { jsonrpc: "2.0", id: 101, method: "tools/list" }),
      ),
    );
    const tools = (list.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.length).toBe(11);

    const calc = await json(
      await R.mcp.POST(
        postReq("http://localhost/api/mcp", {
          jsonrpc: "2.0",
          id: 102,
          method: "tools/call",
          params: {
            name: "calculate_landed_cost",
            arguments: {
              description: "плитка керамическая",
              pieces: 120,
              chargeableKg: 500,
              goodsValue: 3000,
              currency: "USD",
            },
          },
        }),
      ),
    );
    const parsed = JSON.parse(
      (calc.result as { content: Array<{ text: string }> }).content[0].text,
    ) as { shelfCostPerUnit: number; catalogRow: { id: string } };
    expect(parsed.catalogRow.id).toBe("tile");
    expect(parsed.shelfCostPerUnit).toBeGreaterThan(0);

    // Крест-проверка движком: MCP без контекста Стола — база фикстуры «худи»
    const base = deskShipment();
    const mirror: Shipment = {
      ...base,
      storyId: undefined,
      description: "плитка керамическая",
      origin: "CN",
      catalogRowId: "tile",
      pieces: 120,
      chargeableKg: 500,
      volumeM3: null,
      goodsValue: 3000,
      currency: "USD",
      unitPrice: undefined,
      incoterm: base.incoterm,
    };
    const winner = computeLanded(mirror).quotes.find((q) => q.isWinner)!;
    expect(parsed.shelfCostPerUnit).toBe(winner.shelfCostPerUnit);

    const write = await json(
      await R.mcp.POST(
        postReq("http://localhost/api/mcp", {
          jsonrpc: "2.0",
          id: 103,
          method: "tools/call",
          params: { name: "update_shipment", arguments: { fields: { targetMarginPct: 30 } } },
        }),
      ),
    );
    expect((write.error as { code: number }).code).toBe(-32000);
    expect((write.error as { message: string }).message).toContain("interactive approval");
  });

  /* ─────────────────── 5. PDF → вскрытие ─────────────────── */

  test("5. PDF-счёт «JOLDA INVOICE 42» → detail → invoiceTextFromUpload → parseInvoice", async () => {
    const pdf = buildPdfMulti([
      "JOLDA INVOICE 42",
      "Freight Yiwu - Shymkent .......... 450 000",
      "Terminal handling ................ 71 500",
      "Total: 691 425",
    ]);
    const up = await upload("invoice42.pdf", pdf, "application/pdf");
    expect(up.ok).toBe(true);
    const file = fileOf(up);
    expect(file.status).toBe("ready");
    expect(file.category).toBe("pdf");
    expect(file.pages).toBe(1);

    const detail = await json(
      await R.detail.GET(getReq(`http://localhost/api/files/${file.id}`), {
        params: Promise.resolve({ id: file.id as string }),
      }),
    );
    const detailFile = fileOf(detail);
    expect((detailFile.extractedText as string)).toContain("JOLDA INVOICE 42");

    // Тот же помощник, что в UI: файл → текст для вскрытия
    const outcome = invoiceTextFromUpload(detailFile as Parameters<typeof invoiceTextFromUpload>[0]);
    expect(outcome.ok).toBe(true);
    expect(outcome.text).toContain("JOLDA INVOICE 42");
    expect(outcome.text).toContain("450 000");

    // Движок: строки счёта, категории, итог
    const parsed = parseInvoice(outcome.text!);
    expect(parsed.title).toBe("JOLDA INVOICE 42");
    expect(parsed.lines.length).toBe(2);
    expect(parsed.lines[0]).toEqual({ label: "Freight Yiwu - Shymkent", amountKzt: 450000, category: "freight" });
    expect(parsed.lines[1]).toEqual({ label: "Terminal handling", amountKzt: 71500, category: "terminal" });
    expect(parsed.totalLineKzt).toBe(691425);
    expect(parsed.linesSumKzt).toBe(521500); // итог больше суммы строк: классика развода
    expect(parsed.weightKg).toBeNull(); // ASCII-фикстура без строки «Вес: … кг» — честно
  });
});

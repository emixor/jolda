/**
 * API-контракты агента Жол: /api/agent/* и /api/mcp.
 *
 * Изоляция — как в api-routes.test.ts: своя тестовая база (общая с агентными
 * тестами, см. helpers/agent-test-env), схема через prisma db push --force-reset,
 * маршруты импортируются ПОСЛЕ env. LLM подменена скриптами (helpers/agent-mocks).
 *
 * Что проверяем:
 *  - валидация чата (400/404/409, rate-limit), вложения, решения по карточкам
 *    (approve/deny) через ОБА входа: /actions/[id] и actionResponse в чате;
 *  - «под надзором» — до approve ничего не исполняется, после — патч с числами
 *    движка, участник пула, отчёт очереди;
 *  - сессия (GET/DELETE), манифест инструментов, MCP-шлюз (чтение можно,
 *    запись — никогда), никогда не 5xx.
 */
import "./helpers/agent-test-env";
import "./helpers/agent-mocks";

import { beforeAll, describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { chatMock, resetMocks, replyCall, toolCall, webMock } from "./helpers/agent-mocks";
import { ensureAgentTestDb, wipeAgentTables } from "./helpers/agent-test-env";
import { getStory, storyToShipment, computeLanded } from "@/engine";
import type { Shipment } from "@/engine/types";

/** IP-счётчик: rate-limit в маршруте считается на IP — обходим уникальными. */
let ipSeq = 1;
function postReq(url: string, body: unknown, ip?: string): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip ?? `198.51.100.${(ipSeq++ % 250) + 1}`,
    },
  });
}
function getReq(url: string): NextRequest {
  return new NextRequest(url, { method: "GET" });
}
function delReq(url: string): NextRequest {
  return new NextRequest(url, { method: "DELETE" });
}
async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

const R = {
  chat: {} as typeof import("@/app/api/agent/chat/route"),
  actions: {} as typeof import("@/app/api/agent/actions/[id]/route"),
  session: {} as typeof import("@/app/api/agent/session/[id]/route"),
  tools: {} as typeof import("@/app/api/agent/tools/route"),
  mcp: {} as typeof import("@/app/api/mcp/route"),
};

beforeAll(async () => {
  await ensureAgentTestDb();
  R.chat = await import("@/app/api/agent/chat/route");
  R.actions = await import("@/app/api/agent/actions/[id]/route");
  R.session = await import("@/app/api/agent/session/[id]/route");
  R.tools = await import("@/app/api/agent/tools/route");
  R.mcp = await import("@/app/api/mcp/route");
  await wipeAgentTables();
  resetMocks();
});

function deskShipment(): Shipment {
  return storyToShipment(getStory("hoodies")!);
}

function script(...items: (string | null)[]): void {
  chatMock.script.length = 0;
  chatMock.calls.length = 0;
  for (const it of items) chatMock.script.push(it);
}

async function chatTurn(
  sessionId: string,
  message: string,
  mode: "readonly" | "supervised",
  extra: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const res = await R.chat.POST(
    postReq("http://localhost/api/agent/chat", {
      sessionId,
      message,
      mode,
      ...extra,
    }),
  );
  expect(res.status).toBe(200);
  return json(res);
}

/** Создать отложенное действие (ход с вызовом инструмента записи). */
async function createPending(
  sessionId: string,
  tool: string,
  args: Record<string, unknown>,
  shipment?: Shipment,
): Promise<{ id: string; data: Record<string, unknown> }> {
  script(toolCall(tool, args));
  const data = await chatTurn(
    sessionId,
    `прошу выполнить ${tool}`,
    "supervised",
    shipment ? { shipment } : {},
  );
  const pending = data.pendingAction as { id: string } | undefined;
  expect(pending).toBeDefined();
  return { id: pending!.id, data };
}

async function decideViaActions(
  actionId: string,
  sessionId: string,
  approved: boolean,
  continuation: string | null,
): Promise<{ status: number; data: Record<string, unknown> }> {
  if (continuation !== null) chatMock.script.push(continuation);
  const res = await R.actions.POST(
    postReq(`http://localhost/api/agent/actions/${actionId}`, { approved, sessionId }),
    { params: Promise.resolve({ id: actionId }) },
  );
  return { status: res.status, data: await json(res) };
}

/* ────────────────────── валидация /api/agent/chat ────────────────────── */

describe("api: agent/chat — валидация", () => {
  test("короткий sessionId — 400", async () => {
    const res = await R.chat.POST(
      postReq("http://localhost/api/agent/chat", {
        sessionId: "short",
        message: "Привет",
        mode: "readonly",
      }),
    );
    expect(res.status).toBe(400);
    const data = await json(res);
    expect(data.ok).toBe(false);
    expect(typeof data.error).toBe("string");
  });

  test("sessionId с недопустимыми символами — 400", async () => {
    const res = await R.chat.POST(
      postReq("http://localhost/api/agent/chat", {
        sessionId: "сессия с пробелами!",
        message: "Привет",
        mode: "readonly",
      }),
    );
    expect(res.status).toBe(400);
  });

  test("сообщение длиннее 2000 символов — 400", async () => {
    const res = await R.chat.POST(
      postReq("http://localhost/api/agent/chat", {
        sessionId: "valid-session-1",
        message: "х".repeat(2001),
        mode: "readonly",
      }),
    );
    expect(res.status).toBe(400);
  });

  test("неизвестный режим — 400", async () => {
    const res = await R.chat.POST(
      postReq("http://localhost/api/agent/chat", {
        sessionId: "valid-session-1",
        message: "Привет",
        mode: "chaos",
      }),
    );
    expect(res.status).toBe(400);
  });

  test("пустое сообщение без решения — 400", async () => {
    const res = await R.chat.POST(
      postReq("http://localhost/api/agent/chat", {
        sessionId: "valid-session-1",
        message: "   ",
        mode: "readonly",
      }),
    );
    expect(res.status).toBe(400);
  });

  test("битое JSON-тело — 400, не 500", async () => {
    const res = await R.chat.POST(
      new NextRequest("http://localhost/api/agent/chat", {
        method: "POST",
        body: "{не json",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.5" },
      }),
    );
    expect(res.status).toBe(400);
  });

  test("кривая партия в теле — 400, движок не падает", async () => {
    const res = await R.chat.POST(
      postReq("http://localhost/api/agent/chat", {
        sessionId: "valid-session-1",
        message: "Считай",
        mode: "readonly",
        shipment: { pieces: "много" },
      }),
    );
    expect(res.status).toBe(400);
  });

  test("rate-limit: 21-й запрос с одного IP — 429", async () => {
    const ip = "203.0.113.77";
    let last = 0;
    for (let i = 0; i < 21; i++) {
      const res = await R.chat.POST(
        postReq(
          "http://localhost/api/agent/chat",
          { sessionId: "x", message: "hi", mode: "readonly" }, // невалидное тело → быстрый 400
          ip,
        ),
      );
      last = res.status;
    }
    expect(last).toBe(429);
  });
});

/* ────────────────────── ход чата: вложения и ответы ────────────────────── */

describe("api: agent/chat — ход", () => {
  test("простой ответ: ok, reply, события, messageId, подсказки", async () => {
    script(replyCall("Я Жол, спрашивай."));
    const data = await chatTurn("api-simple-01", "Привет, кто ты?", "readonly");
    expect(data.ok).toBe(true);
    expect(data.reply).toBe("Я Жол, спрашивай.");
    expect(data.messageId).toBeTruthy();
    expect(data.events).toBeTruthy();
    expect((data.suggestions as string[]).length).toBe(3);
  });

  test("битое вложение тихо падает, валидное уходит в контекст модели", async () => {
    const { db } = await import("@/lib/db");
    const file = await db.uploadFile.create({
      data: {
        filename: "schet-context-1.pdf",
        storedName: "schet-context-1.pdf",
        mimeType: "application/pdf",
        category: "pdf",
        sizeBytes: 90,
        status: "ready",
        extractedText: "Фрахт 450 000 ₸ по счёту 77.",
        summaryRu: "Счёт на фрахт от экспедитора",
      },
    });
    script(replyCall("Вижу счёт."));
    const data = await chatTurn("api-attach-01", "Что в моём счёте?", "readonly", {
      attachmentIds: [file.id, "ghost-file-id-1"],
    });
    expect(data.ok).toBe(true);
    // валидный файл упомянут в контексте промпта
    const prompt = chatMock.calls
      .flat()
      .find((m) => m.content.includes("schet-context-1.pdf"));
    expect(prompt).toBeDefined();
    expect(prompt!.content).toContain("Счёт на фрахт от экспедитора");
    // а пользовательское сообщение сохранило только существующий id
    const userMsg = await db.agentMessage.findFirst({
      where: { sessionId: "api-attach-01", role: "user" },
    });
    expect(JSON.parse(userMsg!.attachmentIds!)).toEqual([file.id]);
  });
});

/* ────────────────── supervised через /api/agent/actions/[id] ────────────────── */

describe("api: actions — approve/deny правки партии", () => {
  test("карточка приходит в ответе хода: diff, риск, заголовок с числами", async () => {
    const { id } = await createPending(
      "api-upd-00001",
      "update_shipment",
      { fields: { targetMarginPct: 30 } },
      deskShipment(),
    );
    expect(id).toBeTruthy();

    const { db } = await import("@/lib/db");
    const action = await db.agentAction.findUnique({ where: { id } });
    expect(action!.status).toBe("pending");
    // до approve: ни пула, ни очереди, патч не применён (его просто нет в БД)
    const pendingPreview = JSON.parse(action!.previewJson!) as {
      headlineRu: string;
      diff: Array<{ field: string; from: string; to: string }>;
    };
    expect(pendingPreview.diff.find((d) => d.field === "targetMarginPct")!.from).toBe("25");
    expect(pendingPreview.headlineRu).toContain("Полка победителя");
  });

  test("approve: patchResult с whitelist-полями и числом «после» от движка", async () => {
    const sessionId = "api-upd-00002";
    const { id } = await createPending(
      sessionId,
      "update_shipment",
      { fields: { targetMarginPct: 30, bazaarCeiling: 8000 } },
      deskShipment(),
    );
    const { status, data } = await decideViaActions(id, sessionId, true, "Готово: маржа 30.");
    expect(status).toBe(200);
    expect(data.ok).toBe(true);
    expect(data.status).toBe("approved");
    expect(data.executed).toBe(true);
    const patchResult = data.patchResult as {
      patch: Record<string, unknown>;
      shelfAfterKzt: number;
      verdictAfter: string;
    };
    expect(patchResult.patch).toEqual({ targetMarginPct: 30, bazaarCeiling: 8000 });
    const after = computeLanded({
      ...deskShipment(),
      targetMarginPct: 30,
      bazaarCeiling: 8000,
    });
    expect(patchResult.shelfAfterKzt).toBe(after.quotes.find((q) => q.isWinner)!.shelfCostPerUnit);
    expect(patchResult.verdictAfter).toBe(after.quotes.find((q) => q.isWinner)!.verdict);
    expect(data.reply).toBe("Готово: маржа 30.");
    const types = (data.events as Array<{ type: string }>).map((e) => e.type);
    expect(types).toContain("permission_granted");
    expect(types).toContain("write_executed");

    const { db } = await import("@/lib/db");
    const action = await db.agentAction.findUnique({ where: { id } });
    expect(action!.status).toBe("executed");
    expect(action!.executedAt).not.toBeNull();
  });

  test("повторное решение по тому же действию — 409", async () => {
    const sessionId = "api-upd-00003";
    const { id } = await createPending(
      sessionId,
      "update_shipment",
      { fields: { pieces: 250 } },
      deskShipment(),
    );
    await decideViaActions(id, sessionId, true, null);
    const second = await decideViaActions(id, sessionId, true, null);
    expect(second.status).toBe(409);
    expect(second.data.error).toContain("решение");
  });

  test("deny: статус denied, ничего не исполнено, реплика признаёт отказ", async () => {
    const sessionId = "api-upd-00004";
    const { id } = await createPending(
      sessionId,
      "update_shipment",
      { fields: { chargeableKg: 999 } },
      deskShipment(),
    );
    const { status, data } = await decideViaActions(id, sessionId, false, "Ладно, не трогаю.");
    expect(status).toBe(200);
    expect(data.status).toBe("denied");
    expect(data.executed).toBe(false);
    expect(data.reply).toBe("Ладно, не трогаю.");
    const types = (data.events as Array<{ type: string }>).map((e) => e.type);
    expect(types).toContain("permission_denied");
    expect(types).not.toContain("write_executed");
    expect(data.patchResult).toBeUndefined();

    const { db } = await import("@/lib/db");
    const action = await db.agentAction.findUnique({ where: { id } });
    expect(action!.status).toBe("denied");
    expect(action!.executedAt).toBeNull();
  });

  test("неизвестное действие — 404, чужая сессия — 409, кривое тело — 400", async () => {
    const missing = await decideViaActions("no-such-action-id", "api-upd-00005", true, null);
    expect(missing.status).toBe(404);

    const sessionId = "api-upd-00006";
    const { id } = await createPending(
      sessionId,
      "update_shipment",
      { fields: { insuranceOn: true } },
      deskShipment(),
    );
    const alien = await decideViaActions(id, "api-other-ss-1", true, null);
    expect(alien.status).toBe(409);

    const res = await R.actions.POST(
      postReq(`http://localhost/api/agent/actions/${id}`, { approved: "да" }),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(400);
  });
});

describe("api: actions — approve вступления в пул", () => {
  test("до подтверждения участника нет, после — PoolMember с optIn true", async () => {
    const { db } = await import("@/lib/db");
    const pool = await db.pool.create({
      data: {
        code: "API-POOL-0001",
        origin: "CN",
        cityRu: "Иу",
        routeId: "cn-rail",
        readyWindowDays: 7,
      },
    });
    const sessionId = "api-optin-001";
    const { id } = await createPending(sessionId, "opt_in_pool", { poolCode: "API-POOL-0001" }, deskShipment());
    expect(await db.poolMember.count({ where: { poolId: pool.id } })).toBe(0);

    const { status, data } = await decideViaActions(id, sessionId, true, "Вступила в пул.");
    expect(status).toBe(200);
    expect(data.executed).toBe(true);
    const member = await db.poolMember.findFirst({ where: { poolId: pool.id } });
    expect(member).not.toBeNull();
    expect(member!.optIn).toBe(true);
    expect(member!.label).toBe("Жол (через агента)");
    expect(member!.userKey).toBe("demo-aigerim");
    expect(member!.cbm).toBe(0.9); // м³ из партии со Стола
  });

  test("opt_in_pool на несуществующий пул — модель получает tool-error", async () => {
    script(
      toolCall("opt_in_pool", { poolCode: "NOPE-POOL-99" }),
      replyCall("Такого пула нет."),
    );
    const data = await chatTurn("api-optin-002", "Вступи в NOPE-POOL-99", "supervised");
    expect(data.pendingAction).toBeUndefined();
    const types = (data.events as Array<{ type: string }>).map((e) => e.type);
    expect(types).toContain("error");
    expect(data.reply).toBe("Такого пула нет.");
  });
});

describe("api: actions — approve отчёта об очереди", () => {
  test("QueueReport создан с постом, часами и заметкой", async () => {
    const { db } = await import("@/lib/db");
    const sessionId = "api-queue-001";
    const { id } = await createPending(sessionId, "report_queue", {
      postId: "khorgos",
      hours: 6,
      note: "три ряда фур",
      reporter: "Айгерим",
    });
    expect(
      await db.queueReport.count({ where: { postId: "khorgos", hours: 6 } }),
    ).toBe(0);

    const { status, data } = await decideViaActions(id, sessionId, true, null); // фолбэк-подтверждение
    expect(status).toBe(200);
    expect(data.executed).toBe(true);
    expect(typeof data.reply).toBe("string");
    expect((data.reply as string).length).toBeGreaterThan(0);
    const row = await db.queueReport.findFirst({
      where: { postId: "khorgos", hours: 6 },
    });
    expect(row).not.toBeNull();
    expect(row!.reporter).toBe("Айгерим");
    expect(row!.note).toBe("три ряда фур");
    expect(row!.demo).toBe(true);
  });
});

/* ────────────────── решения через actionResponse в чате ────────────────── */

describe("api: chat.actionResponse — решение внутри хода", () => {
  test("approve через чат: executed + patchResult + реплика", async () => {
    const sessionId = "api-ar-000001";
    const { id } = await createPending(
      sessionId,
      "update_shipment",
      { fields: { targetMarginPct: 40 } },
      deskShipment(),
    );
    script("Применил: маржу 40%.");
    const res = await R.chat.POST(
      postReq("http://localhost/api/agent/chat", {
        sessionId,
        message: "",
        mode: "supervised",
        actionResponse: { actionId: id, approved: true },
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.reply).toBe("Применил: маржу 40%.");
    const patchResult = data.patchResult as { patch: Record<string, unknown> };
    expect(patchResult.patch).toEqual({ targetMarginPct: 40 });
    const types = (data.events as Array<{ type: string }>).map((e) => e.type);
    expect(types).toContain("write_executed");
  });

  test("повторное решение через чат — 409", async () => {
    const sessionId = "api-ar-000002";
    const { id } = await createPending(
      sessionId,
      "report_queue",
      { postId: "dostyk", hours: 3 },
    );
    script(null); // фолбэк-реплика
    const first = await R.chat.POST(
      postReq("http://localhost/api/agent/chat", {
        sessionId,
        message: "",
        mode: "supervised",
        actionResponse: { actionId: id, approved: true },
      }),
    );
    expect(first.status).toBe(200);
    const second = await R.chat.POST(
      postReq("http://localhost/api/agent/chat", {
        sessionId,
        message: "",
        mode: "supervised",
        actionResponse: { actionId: id, approved: true },
      }),
    );
    expect(second.status).toBe(409);
  });

  test("несуществующее действие — 404", async () => {
    const res = await R.chat.POST(
      postReq("http://localhost/api/agent/chat", {
        sessionId: "api-ar-000003",
        message: "",
        mode: "supervised",
        actionResponse: { actionId: "ghost-action-1", approved: true },
      }),
    );
    expect(res.status).toBe(404);
  });
});

/* ────────────────────────── сессия и манифест ────────────────────────── */

describe("api: session + tools", () => {
  test("GET сессии: хронология, роли, toolName, новые снизу", async () => {
    script(
      toolCall("list_files", {}),
      replyCall("Вот файлы."),
    );
    const chatData = await chatTurn("api-session-01", "Что загружено?", "readonly");
    expect(chatData.ok).toBe(true);

    const res = await R.session.GET(getReq("http://localhost/api/agent/session/api-session-01"), {
      params: Promise.resolve({ id: "api-session-01" }),
    });
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    const messages = data.messages as Array<{
      id: string;
      role: string;
      content: string;
      toolName?: string;
      createdAt: string;
    }>;
    expect(messages.length).toBeGreaterThanOrEqual(3);
    const roles = messages.map((m) => m.role);
    expect(roles[0]).toBe("user");
    expect(roles).toContain("tool");
    const toolMsg = messages.find((m) => m.role === "tool");
    expect(toolMsg!.toolName).toBe("list_files");
    // новые сообщения внизу: последнее — финальная реплика ассистента
    expect(messages[messages.length - 1].role).toBe("assistant");
    expect(messages[messages.length - 1].content).toBe("Вот файлы.");
  });

  test("DELETE стирает сообщения и действия, повторный DELETE — ок", async () => {
    const { db } = await import("@/lib/db");
    const sessionId = "api-session-02";
    await createPending(sessionId, "report_queue", { postId: "kaplanbek", hours: 4 });

    const res = await R.session.DELETE(
      delReq(`http://localhost/api/agent/session/${sessionId}`),
      { params: Promise.resolve({ id: sessionId }) },
    );
    expect(res.status).toBe(200);
    expect((await json(res)).ok).toBe(true);
    expect(await db.agentMessage.count({ where: { sessionId } })).toBe(0);
    expect(await db.agentAction.count({ where: { sessionId } })).toBe(0);

    const again = await R.session.DELETE(
      delReq(`http://localhost/api/agent/session/${sessionId}`),
      { params: Promise.resolve({ id: sessionId }) },
    );
    expect(again.status).toBe(200);
  });

  test("GET манифеста: 11 инструментов для бейджа UI", async () => {
    const res = await R.tools.GET();
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    const tools = data.tools as Array<{ name: string; readOnly: boolean }>;
    expect(tools.length).toBe(11);
    expect(new Set(tools.map((t) => t.name)).size).toBe(11);
  });
});

/* ────────────────────────────── MCP-шлюз ────────────────────────────── */

describe("api: mcp — JSON-RPC 2.0", () => {
  test("initialize: протокол, возможности, сервер", async () => {
    const res = await R.mcp.POST(
      postReq("http://localhost/api/mcp", {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {},
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.jsonrpc).toBe("2.0");
    expect(data.id).toBe(1);
    const result = data.result as Record<string, unknown>;
    expect(result.protocolVersion).toBe("2024-11-05");
    expect(result.serverInfo).toEqual({ name: "jolda-agent", version: "1.0.0" });
    expect(result.capabilities).toEqual({ tools: {} });
  });

  test("tools/list: 11 инструментов со схемами", async () => {
    const res = await R.mcp.POST(
      postReq("http://localhost/api/mcp", {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    const tools = (data.result as { tools: Array<{ name: string; inputSchema: unknown }> }).tools;
    expect(tools.length).toBe(11);
    for (const t of tools) {
      expect(typeof t.name).toBe("string");
      expect(t.inputSchema).toBeDefined();
    }
  });

  test("tools/call calculate_landed_cost: настоящий расчёт движка", async () => {
    const res = await R.mcp.POST(
      postReq("http://localhost/api/mcp", {
        jsonrpc: "2.0",
        id: 3,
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
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    const result = data.result as { content: Array<{ type: string; text: string }> };
    expect(result.content[0].type).toBe("text");
    const parsed = JSON.parse(result.content[0].text) as {
      catalogRow: { id: string };
      shelfCostPerUnit: number;
    };
    expect(parsed.catalogRow.id).toBe("tile");
    expect(parsed.shelfCostPerUnit).toBeGreaterThan(0);
  });

  test("tools/call update_shipment — -32000: MCP не мутирует", async () => {
    const res = await R.mcp.POST(
      postReq("http://localhost/api/mcp", {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "update_shipment",
          arguments: { fields: { targetMarginPct: 30 } },
        },
      }),
    );
    const data = await json(res);
    expect((data.error as { code: number }).code).toBe(-32000);
    expect((data.error as { message: string }).message).toContain("interactive approval");
  });

  test("tools/call opt_in_pool и report_queue — тоже -32000", async () => {
    for (const name of ["opt_in_pool", "report_queue"]) {
      const res = await R.mcp.POST(
        postReq("http://localhost/api/mcp", {
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name, arguments: {} },
        }),
      );
      const data = await json(res);
      expect((data.error as { code: number }).code).toBe(-32000);
    }
  });

  test("tools/call неизвестного инструмента — isError, не 5xx", async () => {
    const res = await R.mcp.POST(
      postReq("http://localhost/api/mcp", {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "teleport", arguments: {} },
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    const result = data.result as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("teleport");
  });

  test("tools/call с кривыми аргументами — isError с русским пояснением", async () => {
    const res = await R.mcp.POST(
      postReq("http://localhost/api/mcp", {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "calculate_landed_cost",
          arguments: { description: "кварк-глюонная плазма", pieces: 10, chargeableKg: 1, goodsValue: 1 },
        },
      }),
    );
    const data = await json(res);
    const result = data.result as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("не нашёл товар");
  });

  test("неизвестный метод — -32601", async () => {
    const res = await R.mcp.POST(
      postReq("http://localhost/api/mcp", { jsonrpc: "2.0", id: 8, method: "resources/list" }),
    );
    const data = await json(res);
    expect((data.error as { code: number }).code).toBe(-32601);
  });

  test("кривой запрос (не 2.0 / без method) — -32600", async () => {
    const bad1 = await R.mcp.POST(
      postReq("http://localhost/api/mcp", { jsonrpc: "1.0", id: 9, method: "tools/list" }),
    );
    expect(((await json(bad1)).error as { code: number }).code).toBe(-32600);
    const bad2 = await R.mcp.POST(
      postReq("http://localhost/api/mcp", { jsonrpc: "2.0", id: 10 }),
    );
    expect(((await json(bad2)).error as { code: number }).code).toBe(-32600);
    const bad3 = await R.mcp.POST(
      postReq("http://localhost/api/mcp", { hello: "world" }),
    );
    expect(((await json(bad3)).error as { code: number }).code).toBe(-32600);
  });

  test("GET — 405", async () => {
    const res = await R.mcp.GET();
    expect(res.status).toBe(405);
    const data = await json(res);
    expect(data.ok).toBe(false);
  });
});

/* ─────────────────── финальная гигиена: не оставляем мусор ─────────────────── */

describe("api: гигиена окружения", () => {
  test("веб-мок выключен — поиск по-прежнему честно отказывает", async () => {
    webMock.outcome = null;
    script(
      toolCall("web_search", { query: "тест" }),
      replyCall("Поиск молчит."),
    );
    const data = await chatTurn("api-hygiene-1", "Поищи в интернете", "readonly");
    expect(data.ok).toBe(true);
    const types = (data.events as Array<{ type: string }>).map((e) => e.type);
    expect(types).toContain("error");
    expect(data.reply).toBe("Поиск молчит.");
  });
});

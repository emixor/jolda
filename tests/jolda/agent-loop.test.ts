/**
 * Тесты ReAct-цикла и инструментов агента Жол.
 *
 * LLM подменён скриптами (helpers/agent-mocks): каждый вызов chat снимает
 * следующий элемент очереди — ход агента детерминирован, как киносценарий.
 * Веб-поиск мокается обёрткой. БД — своя тестовая (см. helpers/agent-test-env).
 *
 * Что проверяем:
 *  - манифест: 11 инструментов, 8 чтения, уникальные имена, живые схемы;
 *  - цикл [tool → reply]: точная последовательность событий, аудит в БД,
 *    цифры результата СОВПАДАЮТ с движком (агент не сочиняет числа);
 *  - supervised: запись останавливает цикл карточкой, ничего не исполняется;
 *  - readonly: запись запрещена, цикл выживает и доотвечает;
 *  - мусор от модели дважды / сеть умерла → детерминированный фолбэк
 *    с НАСТОЯЩИМИ числами движка;
 *  - лимит 6 инструментов, восстановление после неизвестного инструмента;
 *  - каждый инструмент чтения: честные ответы и честные отказы.
 */
import "./helpers/agent-test-env";
import "./helpers/agent-mocks";

import { beforeAll, describe, expect, test } from "bun:test";
import path from "node:path";
import { chatMock, resetMocks, replyCall, toolCall, webMock } from "./helpers/agent-mocks";
import { ensureAgentTestDb, wipeAgentTables } from "./helpers/agent-test-env";
import { computeLanded, getStory, storyToShipment } from "@/engine";
import type { Shipment } from "@/engine/types";

const FACTS_FIXTURE = path.resolve(import.meta.dir, "fixtures", "facts.json");
const FACTS_ABSENT = path.resolve(import.meta.dir, "fixtures", "absent-facts.json");

// Модули — после env и моков (динамически, как в api-routes.test.ts).
const L = {
  loop: {} as typeof import("@/lib/agent/loop"),
  tools: {} as typeof import("@/lib/agent/tools"),
  db: {} as typeof import("@/lib/db").db,
};

beforeAll(async () => {
  await ensureAgentTestDb();
  L.loop = await import("@/lib/agent/loop");
  L.tools = await import("@/lib/agent/tools");
  L.db = (await import("@/lib/db")).db;
  await wipeAgentTables();
  resetMocks();
});

/** Партия со Стола — фикстура истории «худи из Иу». */
function deskShipment(): Shipment {
  return storyToShipment(getStory("hoodies")!);
}

/** Подпись: свежий скрипт для модели. */
function script(...items: (string | null)[]): void {
  chatMock.script.length = 0;
  chatMock.calls.length = 0;
  for (const it of items) chatMock.script.push(it);
}

/** Вкл/выкл пути файла фактов без утечки env в соседние сьюты. */
async function withFactsEnv<T>(p: string, fn: () => Promise<T>): Promise<T> {
  const saved = process.env.JOLDA_FACTS_FILE;
  process.env.JOLDA_FACTS_FILE = p;
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.JOLDA_FACTS_FILE;
    else process.env.JOLDA_FACTS_FILE = saved;
  }
}

/* ─────────────────────────────── манифест ─────────────────────────────── */

describe("агент Жол: манифест инструментов", () => {
  test("ровно 11 инструментов", () => {
    expect(L.tools.TOOL_MANIFEST.length).toBe(11);
  });

  test("8 чтения + 3 записи с правильными именами", () => {
    const read = L.tools.TOOL_MANIFEST.filter((t) => t.readOnly);
    const write = L.tools.TOOL_MANIFEST.filter((t) => !t.readOnly);
    expect(read.length).toBe(8);
    expect(write.map((t) => t.name).sort()).toEqual(
      ["opt_in_pool", "report_queue", "update_shipment"].sort(),
    );
  });

  test("имена уникальны, описание на русском, схемы — JSON Schema-объекты", () => {
    const names = L.tools.TOOL_MANIFEST.map((t) => t.name);
    expect(new Set(names).size).toBe(11);
    for (const t of L.tools.TOOL_MANIFEST) {
      expect(t.descriptionRu.length).toBeGreaterThan(10);
      const schema = t.inputSchema as Record<string, unknown>;
      expect(schema.type).toBe("object");
      expect(schema.properties).toBeDefined();
      expect(Array.isArray(schema.required)).toBe(true);
      expect(() => JSON.stringify(schema)).not.toThrow();
    }
  });
});

/* ────────────────────── цикл: чтение → ответ ────────────────────── */

describe("агент Жол: цикл ReAct [tool → reply]", () => {
  test("последовательность событий точная: turn_start, tool_start, tool_result, reply", async () => {
    script(
      toolCall("calculate_landed_cost", {
        description: "свитер хлопок",
        pieces: 500,
        chargeableKg: 900,
        goodsValue: 20000,
        currency: "CNY",
      }),
      replyCall("Полка готова."),
    );
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-seq-0001",
      message: "Посчитай полку для 500 свитеров",
      mode: "readonly",
    });
    expect(res.ok).toBe(true);
    expect(res.events.map((e) => e.type)).toEqual([
      "turn_start",
      "tool_start",
      "tool_result",
      "reply",
    ]);
    expect(res.events[1].toolName).toBe("calculate_landed_cost");
    expect(res.events[1].label).toBe("Считаю полку");
  });

  test("вызов инструмента сохранён в аудит: args и результат", async () => {
    const toolMsg = await L.db.agentMessage.findFirst({
      where: { sessionId: "loop-seq-0001", role: "tool" },
    });
    expect(toolMsg).not.toBeNull();
    expect(toolMsg!.toolName).toBe("calculate_landed_cost");
    const args = JSON.parse(toolMsg!.toolArgs!) as Record<string, unknown>;
    expect(args.pieces).toBe(500);
    expect(args.chargeableKg).toBe(900);
    const result = JSON.parse(toolMsg!.toolResult!) as Record<string, unknown>;
    expect(result.shelfCostPerUnit).toBeGreaterThan(0);
    expect(result.catalogRow).toMatchObject({ id: "hoodie", tnved: "6110 20 100 0" });
  });

  test("цифры инструмента = цифры движка: агент не сочиняет полку", async () => {
    const toolMsg = await L.db.agentMessage.findFirst({
      where: { sessionId: "loop-seq-0001", role: "tool" },
    });
    const result = JSON.parse(toolMsg!.toolResult!) as { shelfCostPerUnit: number };
    const base = deskShipment();
    const expected = computeLanded({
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
      incoterm: "EXW",
    });
    const expectedWinner = expected.quotes.find((q) => q.isWinner)!;
    expect(result.shelfCostPerUnit).toBe(expectedWinner.shelfCostPerUnit);
  });

  test("финальная реплика сохранена ассистентом, ответ и подсказки на месте", async () => {
    script(replyCall("Привет! Я Жол."));
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-reply-01",
      message: "Привет",
      mode: "readonly",
    });
    expect(res.ok).toBe(true);
    expect(res.reply).toBe("Привет! Я Жол.");
    expect(res.messageId).toBeTruthy();
    expect(res.events.map((e) => e.type)).toEqual(["turn_start", "reply"]);
    expect(res.suggestions?.length).toBe(3);
    const saved = await L.db.agentMessage.findFirst({
      where: { sessionId: "loop-reply-01", role: "assistant" },
      orderBy: { createdAt: "desc" },
    });
    expect(saved?.content).toBe("Привет! Я Жол.");
  });

  test("несколько инструментов подряд: list_files → query_archive → reply", async () => {
    await L.db.uploadFile.create({
      data: {
        filename: "a.pdf",
        storedName: "a.pdf",
        mimeType: "application/pdf",
        category: "pdf",
        sizeBytes: 10,
        status: "ready",
      },
    });
    await L.db.promiseRecord.create({
      data: {
        publicId: "J-AGNT01",
        version: 1,
        fingerprint: "aaaa1111",
        routeId: "cn-rail",
        catalogTnved: "6110 20 100 0",
        shelfKzt: 5866,
        clientPriceKzt: 7100,
        totalKzt: 1173127,
        validUntil: new Date(),
        payload: "{}",
      },
    });
    script(
      toolCall("list_files", {}),
      toolCall("query_archive", { limit: 5 }),
      replyCall("Посмотрел файлы и архив."),
    );
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-multi-01",
      message: "Что у меня загружено и что в архиве?",
      mode: "readonly",
    });
    expect(res.ok).toBe(true);
    expect(res.events.map((e) => e.type)).toEqual([
      "turn_start",
      "tool_start",
      "tool_result",
      "tool_start",
      "tool_result",
      "reply",
    ]);
    const toolMsgs = await L.db.agentMessage.findMany({
      where: { sessionId: "loop-multi-01", role: "tool" },
      orderBy: { createdAt: "asc" },
    });
    expect(toolMsgs.length).toBe(2);
    expect(toolMsgs[0].toolName).toBe("list_files");
    expect(toolMsgs[1].toolName).toBe("query_archive");
  });

  test("контекст Стола уходит в промпт: полка победителя упомянута модели", async () => {
    script(replyCall("Понял контекст."));
    await L.loop.runAgentTurn({
      sessionId: "loop-ctx-0001",
      message: "Что с моей партией?",
      mode: "readonly",
      shipment: deskShipment(),
    });
    const userPrompt = chatMock.calls[0].find((m) => m.content.startsWith("КОНТЕКСТ"));
    expect(userPrompt).toBeDefined();
    expect(userPrompt!.content).toContain("Худи флисовое");
    expect(userPrompt!.content).toContain("Полка победителя");
    expect(userPrompt!.content).toContain("Партия: 200 ед");
  });

  test("контекст без партии честно говорит «Стол пуст»", async () => {
    script(replyCall("Назови партию."));
    await L.loop.runAgentTurn({
      sessionId: "loop-ctx-empty",
      message: "Что с моей партией?",
      mode: "readonly",
    });
    const userPrompt = chatMock.calls[0].find((m) => m.content.startsWith("КОНТЕКСТ"));
    expect(userPrompt!.content).toContain("Расчёт на Столе пуст");
  });
});

/* ────────────────── supervised: запись останавливает цикл ────────────────── */

describe("агент Жол: инструменты записи под надзором", () => {
  test("update_shipment: карточка подтверждения, diff «до → после», риск medium", async () => {
    script(toolCall("update_shipment", { fields: { targetMarginPct: 30 } }));
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-write-01",
      message: "Поставь маржу 30%",
      mode: "supervised",
      shipment: deskShipment(),
    });
    expect(res.ok).toBe(true);
    expect(res.reply).toBeUndefined(); // реплики нет — цикл стоит на паузе
    expect(res.pendingAction).toBeDefined();
    const pending = res.pendingAction!;
    expect(pending.toolName).toBe("update_shipment");
    expect(pending.titleRu).toBe("Правка партии на Столе");
    expect(pending.riskLevel).toBe("medium");
    const marginLine = pending.diff.find((d) => d.field === "targetMarginPct");
    expect(marginLine).toBeDefined();
    expect(marginLine!.labelRu).toBe("Маржа, %");
    expect(marginLine!.from).toBe("25");
    expect(marginLine!.to).toBe("30");
    expect(res.events.map((e) => e.type)).toContain("permission_request");
  });

  test("update_shipment: заголовок с настоящими числами «до → после» от движка", async () => {
    const action = await L.db.agentAction.findFirst({
      where: { sessionId: "loop-write-01" },
    });
    expect(action).not.toBeNull();
    const preview = JSON.parse(action!.previewJson!) as { headlineRu?: string };
    expect(preview.headlineRu).toBeDefined();
    expect(preview.headlineRu!).toContain("Полка победителя");
    expect(preview.headlineRu!).toContain("→");
    expect(preview.headlineRu!).toContain("₸");
  });

  test("пауза: действие pending, НИЧЕГО не исполнено", async () => {
    const action = await L.db.agentAction.findFirst({
      where: { sessionId: "loop-write-01" },
    });
    expect(action!.status).toBe("pending");
    expect(action!.argsJson).toContain("targetMarginPct");
    // Ни участников пула, ни отчётов очереди правка партии не создаёт вовсе.
    expect(await L.db.poolMember.count()).toBe(0);
    expect(await L.db.queueReport.count()).toBe(0);
    const saved = await L.db.agentMessage.findFirst({
      where: { sessionId: "loop-write-01", role: "assistant" },
    });
    expect(saved?.content).toContain("Жду подтверждения");
  });

  test("opt_in_pool: пул не найден — честный tool-error, цикл жив", async () => {
    script(
      toolCall("opt_in_pool", { poolCode: "NO-SUCH-POOL" }),
      replyCall("Пула нет, проверь код."),
    );
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-optin-01",
      message: "Вступи в пул NO-SUCH-POOL",
      mode: "supervised",
    });
    expect(res.ok).toBe(true);
    expect(res.events.map((e) => e.type)).toEqual([
      "turn_start",
      "tool_start",
      "error",
      "reply",
    ]);
    expect(res.events[2].toolName).toBe("opt_in_pool");
  });

  test("opt_in_pool: карточка low-риска с городом пула", async () => {
    const pool = await L.db.pool.create({
      data: {
        code: "LOOP-POOL-01",
        origin: "CN",
        cityRu: "Иу",
        routeId: "cn-rail",
        readyWindowDays: 7,
      },
    });
    expect(pool.code).toBe("LOOP-POOL-01");
    script(toolCall("opt_in_pool", { poolCode: "LOOP-POOL-01" }));
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-optin-02",
      message: "Вступи в пул LOOP-POOL-01",
      mode: "supervised",
      shipment: deskShipment(),
    });
    expect(res.pendingAction!.riskLevel).toBe("low");
    const poolLine = res.pendingAction!.diff.find((d) => d.field === "pool");
    expect(poolLine!.to).toContain("Иу");
    // до подтверждения участник не создаётся
    expect(await L.db.poolMember.count({ where: { poolId: pool.id } })).toBe(0);
  });

  test("report_queue: карточка с постом, часами и заметкой", async () => {
    script(toolCall("report_queue", { postId: "khorgos", hours: 6, note: "три ряда фур" }));
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-queue-01",
      message: "Запиши: Хоргос, 6 часов",
      mode: "supervised",
    });
    expect(res.pendingAction!.riskLevel).toBe("low");
    const diff = res.pendingAction!.diff;
    expect(diff.find((d) => d.labelRu === "Часов в очереди")!.to).toBe("6");
    expect(diff.find((d) => d.labelRu === "Заметка")!.to).toBe("три ряда фур");
    expect(diff.find((d) => d.labelRu === "Кто сообщил")!.to).toBe("Жол (агент)");
    expect(await L.db.queueReport.count()).toBe(0);
  });

  test("report_queue: неверный пост и часы вне диапазона — tool-error", async () => {
    await expect(
      L.tools.buildWritePreview("report_queue", { postId: "atlantic", hours: 5 }, undefined),
    ).rejects.toThrow(/пост/i);
    await expect(
      L.tools.buildWritePreview("report_queue", { postId: "khorgos", hours: 241 }, undefined),
    ).rejects.toThrow(/часы/i);
  });

  test("update_shipment: неизвестное поле — ошибка со списком разрешённых", async () => {
    await expect(
      L.tools.buildWritePreview(
        "update_shipment",
        { fields: { evilField: 1 } },
        deskShipment(),
      ),
    ).rejects.toThrow(/evilField/);
    try {
      await L.tools.buildWritePreview(
        "update_shipment",
        { fields: { evilField: 1 } },
        deskShipment(),
      );
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toContain("targetMarginPct"); // список разрешённых
      expect((e as Error).message).toContain("uzPostId");
    }
  });

  test("update_shipment: маржа вне диапазона — отказ с русским пояснением", async () => {
    await expect(
      L.tools.buildWritePreview(
        "update_shipment",
        { fields: { targetMarginPct: 95 } },
        deskShipment(),
      ),
    ).rejects.toThrow(/Маржа/);
  });

  test("update_shipment: пустая правка — отказ", async () => {
    await expect(
      L.tools.buildWritePreview("update_shipment", { fields: {} }, deskShipment()),
    ).rejects.toThrow(/пуста/i);
  });
});

/* ────────────────── readonly: запись запрещена архитектурно ────────────────── */

describe("агент Жол: режим только чтение", () => {
  test("update_shipment → ошибка, действия не создано, модель получила отказ", async () => {
    script(
      toolCall("update_shipment", { fields: { targetMarginPct: 30 } }),
      replyCall("Запись отключена, сказал словами."),
    );
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-readonly-1",
      message: "Поставь маржу 30%",
      mode: "readonly",
      shipment: deskShipment(),
    });
    expect(res.ok).toBe(true);
    expect(res.pendingAction).toBeUndefined();
    expect(res.events.map((e) => e.type)).toEqual([
      "turn_start",
      "tool_start",
      "error",
      "reply",
    ]);
    expect(res.events[1].toolName).toBe("update_shipment");
    expect(res.events[2].label).toBe("Запись отключена");
    expect(await L.db.agentAction.count({ where: { sessionId: "loop-readonly-1" } })).toBe(0);
    // модели отправлен корректирующий отказ
    const corrective = chatMock.calls[1].find((m) => m.content.includes("запись отключена"));
    expect(corrective).toBeDefined();
    expect(res.reply).toBe("Запись отключена, сказал словами.");
  });

  test("в readonly промпте нет инструментов записи вообще", async () => {
    script(replyCall("Ок."));
    await L.loop.runAgentTurn({
      sessionId: "loop-readonly-2",
      message: "Что умеешь?",
      mode: "readonly",
    });
    const system = chatMock.calls[0].find((m) => m.role === "system")!;
    expect(system.content).toContain("ТОЛЬКО ЧТЕНИЕ");
    expect(system.content).not.toContain("update_shipment");
    expect(system.content).not.toContain("opt_in_pool");
    expect(system.content).not.toContain("report_queue");
  });

  test("в supervised промпте режим «под надзором» и записи видны", async () => {
    script(replyCall("Ок."));
    await L.loop.runAgentTurn({
      sessionId: "loop-superv-01",
      message: "Что умеешь?",
      mode: "supervised",
    });
    const system = chatMock.calls[0].find((m) => m.role === "system")!;
    expect(system.content).toContain("ПОД НАДЗОРОМ");
    expect(system.content).toContain("update_shipment");
  });
});

/* ────────────────── устойчивость цикла ────────────────── */

describe("агент Жол: устойчивость цикла", () => {
  test("неизвестный инструмент → ошибка + восстановление до ответа", async () => {
    script(toolCall("teleport", { where: "shymkent" }), replyCall("Такого инструмента нет."));
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-unknown-1",
      message: "Телепортируй груз",
      mode: "readonly",
    });
    expect(res.ok).toBe(true);
    expect(res.events.map((e) => e.type)).toEqual(["turn_start", "error", "reply"]);
    // корректирующее сообщение содержит и имя ошибки, и доступные инструменты
    const corrective = chatMock.calls[1][chatMock.calls[1].length - 1];
    expect(corrective.content).toContain("teleport");
    expect(corrective.content).toContain("calculate_landed_cost");
  });

  test("мусор от модели дважды → детерминированный фолбэк с числами движка", async () => {
    script("мусор без JSON", "ещё мусор (не JSON)");
    const shipment = deskShipment();
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-garbage-1",
      message: "Посчитай полку, пожалуйста",
      mode: "readonly",
      shipment,
    });
    expect(res.ok).toBe(true);
    const winner = computeLanded(shipment).quotes.find((q) => q.isWinner)!;
    expect(res.reply).toContain(String(winner.shelfCostPerUnit));
    expect(res.reply).toContain("движок");
  });

  test("сеть умерла (chat = null дважды) → фолбэк с числами движка", async () => {
    script(); // пустой скрипт: каждый вызов chat вернёт null
    const shipment = deskShipment();
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-null-001",
      message: "Сколько мне обойдётся партия?",
      mode: "readonly",
      shipment,
    });
    expect(res.ok).toBe(true);
    const winner = computeLanded(shipment).quotes.find((q) => q.isWinner)!;
    expect(res.reply).toContain(String(winner.shelfCostPerUnit));
    expect(chatMock.calls.length).toBe(2); // одна корректирующая попытка, потом фолбэк
  });

  test("лимит 6 инструментов: цикл завершается принудительным ответом", async () => {
    chatMock.impl = async () => toolCall("list_files", {});
    try {
      const res = await L.loop.runAgentTurn({
        sessionId: "loop-cap-0001",
        message: "покажи файлы",
        mode: "readonly",
      });
      expect(res.ok).toBe(true);
      expect(res.events.filter((e) => e.type === "tool_result").length).toBe(6);
      expect(typeof res.reply).toBe("string");
      expect(res.reply!.length).toBeGreaterThan(0);
      // сообщений инструмента ровно шесть — седьмого вызова не случилось
      const toolMsgs = await L.db.agentMessage.findMany({
        where: { sessionId: "loop-cap-0001", role: "tool" },
      });
      expect(toolMsgs.length).toBe(6);
    } finally {
      chatMock.impl = null;
    }
  });

  test("fallbackReply: приветствие, очередь, пустой Стол — без выдуманных цифр", () => {
    const hi = L.loop.fallbackReply("Привет, Жол!");
    expect(hi).toContain("Жол");
    const queue = L.loop.fallbackReply("Какая очередь на Конысбаевой?");
    expect(queue.toLowerCase()).not.toContain("5866");
    expect(queue.length).toBeGreaterThan(10);
    const empty = L.loop.fallbackReply("Посчитай полку");
    expect(empty).toContain("пуст"); // Стол пуст — честно
  });
});

/* ────────────────── инструменты чтения: юнит-проверки ────────────────── */

describe("агент Жол: web_search", () => {
  test("обёртка вернула результаты — текст с доменом и датой", async () => {
    webMock.outcome = {
      results: [
        {
          url: "https://kurs.kz/cny",
          name: "Курс юаня к тенге",
          snippet: "64,1 ₸ за юань",
          host_name: "kurs.kz",
          rank: 1,
          date: "2026-11-09",
        },
        {
          url: "https://nbk.kz/rates",
          name: "Официальные курсы НБК",
          snippet: "Курсы на дату",
          host_name: "nbk.kz",
          rank: 2,
        },
      ],
      text: "",
    };
    webMock.outcome.text =
      "1. Курс юаня к тенге — kurs.kz (2026-11-09): 64,1 ₸ за юань\n2. Официальные курсы НБК — nbk.kz: Курсы на дату";
    const result = (await L.tools.runReadTool("web_search", {
      query: "курс юаня к тенге",
    })) as { text: string; results: Array<{ host_name: string }> };
    expect(result.results.length).toBe(2);
    expect(result.text).toContain("kurs.kz");
    expect(result.text).toContain("nbk.kz");
    expect(result.text).toContain("2026-11-09");
  });

  test("обёртка недоступна → tool-error «поиск недоступен», цикл выживает", async () => {
    webMock.outcome = null;
    script(
      toolCall("web_search", { query: "курс юаня" }),
      replyCall("Поиск лежит, но без него скажу: смотри факты."),
    );
    const res = await L.loop.runAgentTurn({
      sessionId: "loop-web-0001",
      message: "Найди курс юаня",
      mode: "readonly",
    });
    expect(res.ok).toBe(true);
    expect(res.events.map((e) => e.type)).toEqual([
      "turn_start",
      "tool_start",
      "error",
      "reply",
    ]);
    const err = res.events[2];
    expect((err.data as { message: string }).message).toContain("поиск недоступен");
  });
});

describe("агент Жол: read_document", () => {
  test("файл есть → модель отвечает по тексту (из скрипта)", async () => {
    const file = await L.db.uploadFile.create({
      data: {
        filename: "schet-freight.pdf",
        storedName: "schet-freight.pdf",
        mimeType: "application/pdf",
        category: "pdf",
        sizeBytes: 120,
        status: "ready",
        extractedText: "Счёт: фрахт 450 000 ₸, терминал 90 000 ₸. Итого 540 000 ₸.",
        summaryRu: "Счёт на фрахт",
      },
    });
    // второй элемент скрипта — ответ модели НА ВОПРОС ПО ДОКУМЕНТУ
    chatMock.script.length = 0;
    chatMock.script.push("По счёту: фрахт 450 000 ₸, терминал 90 000 ₸.");
    const result = (await L.tools.runReadTool("read_document", {
      fileId: file.id,
      question: "какой итог?",
    })) as { answer: string; filename: string };
    expect(result.answer).toContain("450 000");
    expect(result.filename).toBe("schet-freight.pdf");
  });

  test("модель молчит → честный фолбэк: первые символы текста документа", async () => {
    const file = await L.db.uploadFile.create({
      data: {
        filename: "packing.txt",
        storedName: "packing.txt",
        mimeType: "text/plain",
        category: "text",
        sizeBytes: 50,
        status: "ready",
        extractedText: "Упаковка: 14 коробок, 180 кг, паллеты EUR.",
      },
    });
    chatMock.script.length = 0; // chat → null
    const result = (await L.tools.runReadTool("read_document", {
      fileId: file.id,
      question: "сколько коробок?",
    })) as { answer: string; fallback: boolean };
    expect(result.fallback).toBe(true);
    expect(result.answer).toContain("14 коробок");
  });

  test("файла нет / битый → tool-error «файл не читается»", async () => {
    await expect(
      L.tools.runReadTool("read_document", { fileId: "ghost-id", question: "?" }),
    ).rejects.toThrow("файл не читается");
    const broken = await L.db.uploadFile.create({
      data: {
        filename: "broken.pdf",
        storedName: "broken.pdf",
        mimeType: "application/pdf",
        category: "pdf",
        sizeBytes: 10,
        status: "failed",
        error: "parse error",
      },
    });
    await expect(
      L.tools.runReadTool("read_document", { fileId: broken.id, question: "?" }),
    ).rejects.toThrow("файл не читается");
  });

  test("регресс: модель прислала ИМЯ файла вместо id — плечо, не ошибка", async () => {
    // Живой случай из E2E: модель звала read_document с fileId="freight-invoice.txt".
    // Инструмент обязан найти файл по точному имени — иначе «Спросить Жола»
    // из библиотеки документов падает на ровном месте.
    const file = await L.db.uploadFile.create({
      data: {
        filename: "freight-invoice.txt",
        storedName: "freight-invoice.txt",
        mimeType: "text/plain",
        category: "text",
        sizeBytes: 207,
        status: "ready",
        extractedText: "Фрахт 402 000 ₸. Терминал 95 000 ₸. Итого 838 000 ₸.",
        summaryRu: "Счёт экспедитора",
      },
    });
    chatMock.script.length = 0;
    chatMock.script.push("Фрахт 402 000 ₸, терминал 95 000 ₸, итог 838 000 ₸.");
    const byName = (await L.tools.runReadTool("read_document", {
      fileId: "freight-invoice.txt",
      question: "ключевые суммы?",
    })) as { answer: string; filename: string };
    expect(byName.answer).toContain("402 000");
    expect(byName.filename).toBe(file.filename);
    // и по id, как раньше — оба пути живы
    const byId = (await L.tools.runReadTool("read_document", {
      fileId: file.id,
      question: "итог?",
    })) as { answer: string };
    expect(byId.answer).toContain("838 000");
  });
});

describe("агент Жол: get_verified_facts", () => {
  test("факт из БД отдаётся строкой «источник + проверено»", async () => {
    await L.db.referenceFact.deleteMany();
    await L.db.referenceFact.create({
      data: {
        key: "fx-cny-test",
        category: "fx",
        labelRu: "Курс юаня",
        value: "64",
        unit: " ₸/CNY",
        sourceName: "НБК РК",
        sourceUrl: "https://nationalbank.kz",
        asOf: "2026-11-09",
      },
    });
    const result = (await L.tools.runReadTool("get_verified_facts", {})) as {
      source: string;
      lines: string[];
    };
    expect(result.source).toBe("db");
    expect(result.lines[0]).toBe(
      "«Курс юаня»: 64 ₸/CNY — источник: НБК РК, проверено 2026-11-09",
    );
  });

  test("фильтр по категории работает", async () => {
    const result = (await L.tools.runReadTool("get_verified_facts", {
      category: "duty",
    })) as { count: number };
    expect(result.count).toBe(0);
  });

  test("БД пуста и файла нет → «факты ещё не загружены»", async () => {
    await L.db.referenceFact.deleteMany();
    await withFactsEnv(FACTS_ABSENT, async () => {
      await expect(L.tools.runReadTool("get_verified_facts", {})).rejects.toThrow(
        "факты ещё не загружены",
      );
    });
  });

  test("БД пуста, но есть бандл-файл → факты из файла в том же формате", async () => {
    await L.db.referenceFact.deleteMany();
    await withFactsEnv(FACTS_FIXTURE, async () => {
      const result = (await L.tools.runReadTool("get_verified_facts", {})) as {
        source: string;
        count: number;
        lines: string[];
      };
      expect(result.source).toBe("file");
      expect(result.count).toBe(2);
      expect(result.lines[0]).toContain("НБК РК (фикстура)");
      expect(result.lines[0]).toContain("проверено 2026-11-08");
    });
    await L.db.referenceFact.deleteMany();
  });
});

describe("агент Жол: search_hs_code", () => {
  test("«свитер хлопок» → сверху трикотаж из каталога", async () => {
    const result = (await L.tools.runReadTool("search_hs_code", {
      description: "свитер хлопок",
    })) as { top: Array<{ id: string; tnved: string; vatRatePct: number }> };
    expect(result.top.length).toBeGreaterThan(0);
    expect(result.top.length).toBeLessThanOrEqual(3);
    expect(result.top[0].tnved).toBe("6110 20 100 0"); // худи — трикотажная позиция
    expect(result.top[0].vatRatePct).toBe(16);
  });

  test("непонятное описание → честный tool-error", async () => {
    await expect(
      L.tools.runReadTool("search_hs_code", { description: "космический корабль" }),
    ).rejects.toThrow(/не нашёл товар/i);
  });
});

describe("агент Жол: find_pool", () => {
  test("пулы с участниками и фильтром по происхождению", async () => {
    await L.db.pool.deleteMany();
    const cn = await L.db.pool.create({
      data: {
        code: "FIND-CN-0001",
        origin: "CN",
        cityRu: "Иу",
        routeId: "cn-rail",
        readyWindowDays: 5,
      },
    });
    const uz = await L.db.pool.create({
      data: {
        code: "FIND-UZ-0001",
        origin: "UZ",
        cityRu: "Ташкент",
        routeId: "uz-truck",
        readyWindowDays: 3,
      },
    });
    await L.db.poolMember.create({
      data: {
        poolId: cn.id,
        label: "Аня",
        cbm: 2.5,
        kg: 400,
        cargoClass: "textile",
        readyDateIso: "2026-11-12",
        optIn: false,
      },
    });
    await L.db.poolMember.create({
      data: {
        poolId: cn.id,
        label: "Бota",
        cbm: 1.5,
        kg: 200,
        cargoClass: "home",
        readyDateIso: "2026-11-13",
        optIn: false,
      },
    });

    const all = (await L.tools.runReadTool("find_pool", {})) as {
      pools: Array<{ code: string; memberCount: number; totalCbm: number }>;
    };
    expect(all.pools.length).toBe(2);
    const cnPool = all.pools.find((p) => p.code === "FIND-CN-0001")!;
    expect(cnPool.memberCount).toBe(2);
    expect(cnPool.totalCbm).toBe(4);

    const uzOnly = (await L.tools.runReadTool("find_pool", { origin: "UZ" })) as {
      pools: Array<{ code: string }>;
    };
    expect(uzOnly.pools.length).toBe(1);
    expect(uzOnly.pools[0].code).toBe("FIND-UZ-0001");
    expect(uz.id).toBeTruthy();
  });
});

describe("агент Жол: query_archive и list_files", () => {
  test("архив отдаёт замороженные обещания с полями", async () => {
    await L.db.promiseRecord.create({
      data: {
        publicId: "J-ARCHV01",
        version: 2,
        fingerprint: "bbbb2222",
        routeId: "cn-truck",
        catalogTnved: "6110 20 100 0",
        shelfKzt: 5866,
        clientPriceKzt: 7100,
        totalKzt: 1173127,
        validUntil: new Date(),
        payload: "{}",
      },
    });
    const result = (await L.tools.runReadTool("query_archive", { limit: 1 })) as {
      count: number;
      promises: Array<{ publicId: string; version: number; shelfKzt: number }>;
    };
    expect(result.count).toBe(1);
    expect(result.promises[0].publicId).toBe("J-ARCHV01");
    expect(result.promises[0].version).toBe(2);
    expect(result.promises[0].shelfKzt).toBe(5866);
  });

  test("лимит архива больше 20 урезается до 20", async () => {
    const result = (await L.tools.runReadTool("query_archive", { limit: 50 })) as {
      count: number;
    };
    expect(result.count).toBeLessThanOrEqual(20);
  });

  test("list_files: последние файлы с резюме", async () => {
    const result = (await L.tools.runReadTool("list_files", {})) as {
      files: Array<{ filename: string; status: string }>;
    };
    expect(result.files.length).toBeGreaterThan(0);
    expect(result.files.length).toBeLessThanOrEqual(20);
    const names = result.files.map((f) => f.filename);
    expect(names).toContain("schet-freight.pdf");
  });
});

/* ────────────────── исполнение подтверждённого ────────────────── */

describe("агент Жол: исполнение после подтверждения", () => {
  test("executeAction(update_shipment): патч + числа «после» от движка", async () => {
    const shipment = deskShipment();
    const preview = await L.tools.buildWritePreview(
      "update_shipment",
      { fields: { targetMarginPct: 30, pieces: 400 } },
      shipment,
    );
    const executed = await L.tools.executeAction({
      toolName: "update_shipment",
      argsJson: JSON.stringify({ fields: { targetMarginPct: 30, pieces: 400 } }),
      previewJson: JSON.stringify(preview),
    });
    expect(executed.patchResult!.patch).toEqual({ targetMarginPct: 30, pieces: 400 });
    const after = computeLanded({ ...shipment, targetMarginPct: 30, pieces: 400 });
    const winner = after.quotes.find((q) => q.isWinner)!;
    expect(executed.patchResult!.shelfAfterKzt).toBe(winner.shelfCostPerUnit);
    expect(executed.patchResult!.verdictAfter).toBe(winner.verdict);
  });

  test("executeAction(opt_in_pool): участник с optIn true и меткой", async () => {
    const pool = await L.db.pool.create({
      data: {
        code: "EXEC-POOL-01",
        origin: "CN",
        cityRu: "Иу",
        routeId: "cn-rail",
        readyWindowDays: 5,
      },
    });
    const preview = await L.tools.buildWritePreview(
      "opt_in_pool",
      { poolCode: "EXEC-POOL-01" },
      deskShipment(),
    );
    const executed = await L.tools.executeAction({
      toolName: "opt_in_pool",
      argsJson: JSON.stringify({ poolCode: "EXEC-POOL-01" }),
      previewJson: JSON.stringify(preview),
    });
    expect(executed.summaryRu).toContain("EXEC-POOL-01");
    const member = await L.db.poolMember.findFirst({ where: { poolId: pool.id } });
    expect(member).not.toBeNull();
    expect(member!.optIn).toBe(true);
    expect(member!.label).toBe("Жол (через агента)");
    expect(member!.kg).toBe(180); // унаследовал из партии со Стола
  });

  test("executeAction(report_queue): строка QueueReport", async () => {
    const executed = await L.tools.executeAction({
      toolName: "report_queue",
      argsJson: JSON.stringify({ postId: "dostyk", hours: 12, note: "сканируют каждую третью" }),
      previewJson: JSON.stringify({}),
    });
    expect(executed.summaryRu).toContain("12 ч");
    const row = await L.db.queueReport.findFirst({
      where: { postId: "dostyk", hours: 12 },
    });
    expect(row).not.toBeNull();
    expect(row!.reporter).toBe("Жол (агент)");
    expect(row!.note).toBe("сканируют каждую третью");
    expect(row!.demo).toBe(true);
  });
});

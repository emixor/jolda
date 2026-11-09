/**
 * API-контракты: каждая серверная дверь — как она себя ведёт.
 *
 * Изоляция: тесты поднимают СВОЮ базу (db/api-tests.db), схему пушат
 * prisma db push --force-reset, маршруты импортируются динамически
 * ПОСЛЕ подстановки DATABASE_URL — статический import обогнал бы
 * присваивание env и открыл бы девелоперскую базу.
 *
 * Что проверяем (по маршруту):
 *  /api/reports    — валидация, echo, список последних пяти;
 *  /api/promises   — схема, идемпотентность, НЕИЗМЕНЯЕМОСТЬ (409),
 *                    клиентское лицо без себестоимости;
 *  /api/passport   — события, цепочка цела, подделка ломает, подпись головы;
 *  /api/autopsies  — валидация флагов, сводка;
 *  /api/fx         — никогда не 5xx, честный фолбэк, дрейф посчитан;
 *  /api/pools      — публичная доска БЕЗ цен, вступление, 404/409/400;
 *  /api/ai/*       — валидационный слой (без вызова модели).
 */
process.env.DATABASE_URL = "file:/home/z/my-project/db/api-tests.db";

import { beforeAll, describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import path from "node:path";
import { NextRequest } from "next/server";

const TEST_DB = process.env.DATABASE_URL;
const ROOT = path.resolve(import.meta.dir, "../..");

/** IP-счётчик: rate-limit-lite в маршрутах считается на IP — обходим уникальными. */
let ipSeq = 1;
function postReq(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": `198.51.100.${(ipSeq++ % 250) + 1}`,
    },
  });
}
function getReq(url: string): NextRequest {
  return new NextRequest(url, { method: "GET" });
}
async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

// Маршруты подтягиваются в beforeAll — после env и пересоздания базы.
const R = {
  reports: {} as typeof import("@/app/api/reports/route"),
  promises: {} as typeof import("@/app/api/promises/route"),
  promiseShare: {} as typeof import("@/app/api/promises/[id]/route"),
  passportEvents: {} as typeof import("@/app/api/passport/events/route"),
  passportChain: {} as typeof import("@/app/api/passport/[id]/route"),
  passportTamper: {} as typeof import("@/app/api/passport/tamper/route"),
  autopsies: {} as typeof import("@/app/api/autopsies/route"),
  fx: {} as typeof import("@/app/api/fx/route"),
  pools: {} as typeof import("@/app/api/pools/route"),
  aiExtract: {} as typeof import("@/app/api/ai/extract/route"),
  aiDraft: {} as typeof import("@/app/api/ai/draft/route"),
  aiJol: {} as typeof import("@/app/api/ai/jol/route"),
  aiExplain: {} as typeof import("@/app/api/ai/explain/route"),
};

beforeAll(async () => {
  execSync("bunx prisma db push --force-reset --skip-generate", {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: TEST_DB },
    stdio: "pipe",
  });
  R.reports = await import("@/app/api/reports/route");
  R.promises = await import("@/app/api/promises/route");
  R.promiseShare = await import("@/app/api/promises/[id]/route");
  R.passportEvents = await import("@/app/api/passport/events/route");
  R.passportChain = await import("@/app/api/passport/[id]/route");
  R.passportTamper = await import("@/app/api/passport/tamper/route");
  R.autopsies = await import("@/app/api/autopsies/route");
  R.fx = await import("@/app/api/fx/route");
  R.pools = await import("@/app/api/pools/route");
  R.aiExtract = await import("@/app/api/ai/extract/route");
  R.aiDraft = await import("@/app/api/ai/draft/route");
  R.aiJol = await import("@/app/api/ai/jol/route");
  R.aiExplain = await import("@/app/api/ai/explain/route");
});

/* ─────────────────────────── Фикстура обещания ─────────────────────────── */

function promiseFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    publicId: "J-TEST99",
    version: 1,
    createdAtIso: "2026-11-09T12:00:00.000Z",
    validUntilIso: "2026-11-11T12:00:00.000Z",
    fingerprint: "abcd1234",
    routeId: "cn-truck",
    postId: null,
    shelfCostPerUnit: 5866,
    suggestedPrice: 7333,
    clientPrice: 7100,
    totalKzt: 1_173_127,
    arrivalLowDays: 8.3,
    arrivalHighDays: 10.6,
    includedRu: ["доставка до Шымкента", "пошлина"],
    excludedRu: ["вывоз со склада"],
    unitLabelRu: "шт",
    catalogRow: {
      id: "hoodie",
      nameRu: "Худи флисовое (трикотаж)",
      tnved: "6110 20 100 0",
      unitKind: "piece",
    },
    shipment: {
      description: "200 pcs hoodie fleece",
      origin: "CN",
      catalogRowId: "hoodie",
      pieces: 200,
      chargeableKg: 180,
      volumeM3: 0.9,
      goodsValue: 9000,
      currency: "CNY",
      incoterm: "EXW",
      originCertState: "none",
      insuranceOn: false,
      bazaarCeiling: 7100,
      targetMarginPct: 25,
    },
    ...overrides,
  };
}

/* ────────────────────────────── /api/reports ────────────────────────────── */

describe("api: reports — очередь от людей", () => {
  test("валидный отчёт принимается и помечается DEMO", async () => {
    const res = await R.reports.POST(
      postReq("http://localhost/api/reports", {
        postId: "kaplanbek",
        hours: 6,
        reporter: "Айгерим",
        note: " три ряда фур ",
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    const report = data.report as Record<string, unknown>;
    expect(report.demo).toBe(true);
    expect(report.note).toBe("три ряда фур"); // trim
    expect(report.hours).toBe(6);
  });

  test("неизвестный пост — 400, не 500", async () => {
    const res = await R.reports.POST(
      postReq("http://localhost/api/reports", { postId: "atlantic", hours: 5, reporter: "X" }),
    );
    expect(res.status).toBe(400);
  });

  test("часы свыше 240 — 400: телеметрии из космоса не бывает", async () => {
    const res = await R.reports.POST(
      postReq("http://localhost/api/reports", { postId: "kaplanbek", hours: 241, reporter: "X" }),
    );
    expect(res.status).toBe(400);
  });

  test("пустое имя — 400: анонимные очереди не считаем", async () => {
    const res = await R.reports.POST(
      postReq("http://localhost/api/reports", { postId: "kaplanbek", hours: 5, reporter: "  " }),
    );
    expect(res.status).toBe(400);
  });

  test("GET отдаёт последние отчёты только по известным постам", async () => {
    const res = await R.reports.GET();
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    const reports = data.reports as Array<Record<string, unknown>>;
    expect(reports.length).toBeGreaterThanOrEqual(1);
    expect(reports.length).toBeLessThanOrEqual(5);
    for (const r of reports) {
      expect(["konysbayeva", "kaplanbek"]).toContain(r.postId);
    }
  });
});

/* ───────────────────────────── /api/promises ───────────────────────────── */

describe("api: promises — неизменяемый аудит-трейл", () => {
  test("валидное обещание сохраняется", async () => {
    const res = await R.promises.POST(
      postReq("http://localhost/api/promises", promiseFixture()),
    );
    expect(res.status).toBe(200);
    expect((await json(res)).ok).toBe(true);
  });

  test("повтор того же обещания идемпотентен", async () => {
    const res = await R.promises.POST(
      postReq("http://localhost/api/promises", promiseFixture()),
    );
    expect(res.status).toBe(200);
    expect((await json(res)).ok).toBe(true);
  });

  test("тот же publicId с другим отпечатком — 409, запись не перезаписывается", async () => {
    const res = await R.promises.POST(
      postReq("http://localhost/api/promises", promiseFixture({ fingerprint: "ffff9999" })),
    );
    expect(res.status).toBe(409);
    const data = await json(res);
    expect(data.error).toContain("immutable");
  });

  test("publicId не по маске — 400", async () => {
    const res = await R.promises.POST(
      postReq(
        "http://localhost/api/promises",
        promiseFixture({ publicId: "J-TEST01" }), // 0 и 1 вне алфавита
      ),
    );
    expect(res.status).toBe(400);
  });

  test("отпечаток не 8 символов — 400", async () => {
    const res = await R.promises.POST(
      postReq(
        "http://localhost/api/promises",
        promiseFixture({ publicId: "J-TEST98", fingerprint: "abc" }),
      ),
    );
    expect(res.status).toBe(400);
  });

  test("1e999 (бесконечность) — 400, а не 500", async () => {
    const res = await R.promises.POST(
      new NextRequest("http://localhost/api/promises", {
        method: "POST",
        body: '{"publicId":"J-TEST97","version":1,"createdAtIso":"2026-11-09T12:00:00.000Z","validUntilIso":"2026-11-11T12:00:00.000Z","fingerprint":"abcd1234","routeId":"cn-truck","shelfCostPerUnit":1e999,"suggestedPrice":100,"clientPrice":100,"totalKzt":100,"arrivalLowDays":1,"arrivalHighDays":2,"includedRu":[],"excludedRu":[],"unitLabelRu":"шт","catalogRow":{"id":"hoodie","nameRu":"x","tnved":"1","unitKind":"piece"},"shipment":{"description":"x","origin":"CN","catalogRowId":"hoodie","pieces":1,"chargeableKg":1,"goodsValue":1,"currency":"CNY","incoterm":"EXW","originCertState":"none","insuranceOn":false,"bazaarCeiling":null,"targetMarginPct":10}}',
        headers: { "content-type": "application/json" },
      }),
    );
    expect(res.status).toBe(400);
  });

  test("неизвестный маршрут — 400", async () => {
    const res = await R.promises.POST(
      postReq(
        "http://localhost/api/promises",
        promiseFixture({ publicId: "J-TEST96", routeId: "cn-ship" }),
      ),
    );
    expect(res.status).toBe(400);
  });

  test("клиентское лицо по ссылке: БЕЗ себестоимости, маржи и данных поставщика", async () => {
    const res = await R.promiseShare.GET(getReq("http://localhost/api/promises/J-TEST99"), {
      params: Promise.resolve({ id: "J-TEST99" }),
    });
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    const view = data.promise as Record<string, unknown>;
    // Белый список: публичного лица хватает для обещания клиенту…
    expect(view.publicId).toBe("J-TEST99");
    expect(view.clientPrice).toBe(7100);
    expect(view.pieces).toBe(200);
    expect(typeof data.text).toBe("string");
    // …и в нём НЕТ ни одной коммерческой внутренности.
    const raw = JSON.stringify(data);
    for (const secret of [
      "shelfCost",
      "suggestedPrice",
      "goodsValue",
      "margin",
      "currency",
      "incoterm",
      "routeId",
      "catalogRowId",
      "chargeableKg",
      "targetMarginPct",
    ]) {
      expect(raw.includes(secret)).toBe(false);
    }
  });

  test("чужая ссылка — 404 без раскрытия деталей", async () => {
    const res = await R.promiseShare.GET(getReq("http://localhost/api/promises/J-NOPE99"), {
      params: Promise.resolve({ id: "J-NOPE99" }),
    });
    expect(res.status).toBe(404);
  });
});

/* ────────────────────────────── /api/passport ───────────────────────────── */

describe("api: passport — хеш-цепочка как слой доказательств", () => {
  test("заморозка обещания породила первое событие PROMISE_FROZEN", async () => {
    const res = await R.passportChain.GET(
      getReq("http://localhost/api/passport/J-TEST99"),
      { params: Promise.resolve({ id: "J-TEST99" }) },
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    const events = data.events as Array<Record<string, unknown>>;
    expect(events.length).toBe(1);
    expect(events[0].type).toBe("PROMISE_FROZEN");
    expect((data.verification as Record<string, unknown>).intact).toBe(true);
    // Голова подписана HMAC: 64 hex-символа
    expect((data.headSignature as string)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("событие добавляется, цепочка цела, prevHash вшит", async () => {
    const res = await R.passportEvents.POST(
      postReq("http://localhost/api/passport/events", {
        promisePublicId: "J-TEST99",
        type: "NOTE",
        payload: { text: "весы на складе показали 182 кг" },
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    const event = data.event as Record<string, unknown>;
    expect(event.seq).toBe(2);
    const first = await R.passportChain.GET(
      getReq("http://localhost/api/passport/J-TEST99"),
      { params: Promise.resolve({ id: "J-TEST99" }) },
    );
    const chain = await json(first);
    const events = chain.events as Array<Record<string, unknown>>;
    expect(events[1].prevHash).toBe(events[0].hash); // SHA-256 вшит в следующее
    expect((chain.verification as Record<string, unknown>).intact).toBe(true);
  });

  test("неизвестный тип события — 400", async () => {
    const res = await R.passportEvents.POST(
      postReq("http://localhost/api/passport/events", {
        promisePublicId: "J-TEST99",
        type: "TELEPORTED",
        payload: {},
      }),
    );
    expect(res.status).toBe(400);
  });

  test("цепочка живёт и без записи в PromiseRecord — паспорт не справочник", async () => {
    const res = await R.passportEvents.POST(
      postReq("http://localhost/api/passport/events", {
        promisePublicId: "J-CURL88",
        type: "WEIGHT_DECLARED",
        payload: { kg: 181 },
      }),
    );
    expect(res.status).toBe(200);
    expect((await json(res)).ok).toBe(true);
  });

  test("пустая цепочка — 404 «no events»: паспорта без событий не существует", async () => {
    const res = await R.passportChain.GET(
      getReq("http://localhost/api/passport/J-EMPTY1"),
      { params: Promise.resolve({ id: "J-EMPTY1" }) },
    );
    expect(res.status).toBe(404);
    const data = await json(res);
    expect(data.error).toContain("no events");
  });

  test("ДЕМО-подделка: правка задним числом ломает цепь ровно там, где правили", async () => {
    const t = await R.passportTamper.POST(
      postReq("http://localhost/api/passport/tamper", { promisePublicId: "J-TEST99" }),
    );
    expect(t.status).toBe(200);
    const td = await json(t);
    expect(td.ok).toBe(true);
    expect(td.tamperedSeq).toBe(2); // среднее событие

    const res = await R.passportChain.GET(
      getReq("http://localhost/api/passport/J-TEST99"),
      { params: Promise.resolve({ id: "J-TEST99" }) },
    );
    const data = await json(res);
    const v = data.verification as Record<string, unknown>;
    expect(v.intact).toBe(false);
    expect(v.firstBreakSeq).toBe(2);
    expect(typeof v.breakReasonRu).toBe("string");
    expect(data.headSignature).toBeNull(); // сломанной голове подписи нет
  });

  test("подделка несуществующей цепочки — 404", async () => {
    const res = await R.passportTamper.POST(
      postReq("http://localhost/api/passport/tamper", { promisePublicId: "J-GHOST7" }),
    );
    expect(res.status).toBe(404);
  });
});

/* ───────────────────────────── /api/autopsies ───────────────────────────── */

describe("api: autopsies — аудит-трейл вскрытий", () => {
  test("валидное вскрытие записывается с id", async () => {
    const res = await R.autopsies.POST(
      postReq("http://localhost/api/autopsies", {
        promisePublicId: "J-TEST99",
        flagCodes: ["PHANTOM_LINE", "TOTAL_NOT_SUM_OF_LINES"],
        netShiftedKzt: 85752,
        dutyGapKzt: 12251,
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(typeof data.id).toBe("string");
  });

  test("несуществующий код флага — 400", async () => {
    const res = await R.autopsies.POST(
      postReq("http://localhost/api/autopsies", {
        promisePublicId: "J-TEST99",
        flagCodes: ["MAYBE_A_LIE"],
        netShiftedKzt: 0,
        dutyGapKzt: 0,
      }),
    );
    expect(res.status).toBe(400);
  });

  test("id не по маске — 400", async () => {
    const res = await R.autopsies.POST(
      postReq("http://localhost/api/autopsies", {
        promisePublicId: "NOT-A-J-ID",
        flagCodes: [],
        netShiftedKzt: 0,
        dutyGapKzt: 0,
      }),
    );
    expect(res.status).toBe(400);
  });

  test("GET: сводка без payload-деталей", async () => {
    const res = await R.autopsies.GET();
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.count).toBeGreaterThanOrEqual(1);
    const rows = data.autopsies as Array<Record<string, unknown>>;
    expect(rows[0].netShiftedKzt).toBe(85752);
  });

  test("вскрытие оставило событие в паспорте", async () => {
    const res = await R.passportChain.GET(
      getReq("http://localhost/api/passport/J-TEST99"),
      { params: Promise.resolve({ id: "J-TEST99" }) },
    );
    const data = await json(res);
    const types = (data.events as Array<Record<string, unknown>>).map((e) => e.type);
    expect(types).toContain("AUTOPSY_DONE");
  });
});

/* ───────────────────────────────── /api/fx ──────────────────────────────── */

describe("api: fx — живой курс с честным фолбэком", () => {
  test("никогда не 5xx: либо НБК, либо честный фолбэк 453", async () => {
    const res = await R.fx.GET();
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(["nbk", "fallback"]).toContain(data.source);
    expect(data.usdKzt as number).toBeGreaterThan(0);
    expect(data.assumedUsdKzt).toBe(453);
    expect(typeof data.driftPctVsAssumption).toBe("number");
    // Фолбэк подписан честно: это допущение, а не биржа
    if (data.source === "fallback") {
      expect((data.noteRu as string).length).toBeGreaterThan(10);
    }
  });

  test("кэш 10 минут: второй ответ согласован с первым", async () => {
    const [a, b] = await Promise.all([R.fx.GET(), R.fx.GET()]);
    const da = await json(a);
    const db_ = await json(b);
    expect(db_.usdKzt).toBe(da.usdKzt);
    expect(db_.source).toBe(da.source);
  });
});

/* ───────────────────────────────── /api/pools ───────────────────────────── */

describe("api: pools — доска попутчиков без цен", () => {
  test("GET: сид демо-пулов, публичное лицо БЕЗ денег и контактов", async () => {
    const res = await R.pools.GET();
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    const pools = data.pools as Array<Record<string, unknown>>;
    expect(pools.length).toBeGreaterThanOrEqual(1);

    const raw = JSON.stringify(data).toLowerCase();
    for (const leak of [
      "price",
      "kzt",
      "usd",
      "cost",
      "margin",
      "ceiling",
      "₸",
      "$",
      "phone",
      "email",
      "whatsapp",
      "contact",
    ]) {
      expect(raw.includes(leak)).toBe(false);
    }

    const pool = pools[0];
    expect(typeof pool.code).toBe("string");
    expect(typeof pool.capacityCbm).toBe("number");
    const members = pool.members as Array<Record<string, unknown>>;
    expect(members.length).toBeGreaterThanOrEqual(1);
    for (const m of members) {
      expect(typeof m.cbm).toBe("number");
      expect(typeof m.kg).toBe("number");
    }
  });

  test("вступление в несуществующий пул — 404", async () => {
    const res = await R.pools.POST(
      postReq("http://localhost/api/pools", {
        code: "JOLDA-POOL-ZZZ",
        cbm: 0.9,
        kg: 180,
        cargoClass: "textile",
        readyDateIso: "2026-11-12",
      }),
    );
    expect(res.status).toBe(404);
  });

  test("cbm меньше 0,1 — 400", async () => {
    const res = await R.pools.POST(
      postReq("http://localhost/api/pools", {
        code: "JOLDA-POOL-7KQ",
        cbm: 0,
        kg: 180,
        cargoClass: "textile",
        readyDateIso: "2026-11-12",
      }),
    );
    expect(res.status).toBe(400);
  });

  test("неизвестный класс груза — 400", async () => {
    const res = await R.pools.POST(
      postReq("http://localhost/api/pools", {
        code: "JOLDA-POOL-7KQ",
        cbm: 0.9,
        kg: 180,
        cargoClass: "livestock",
        readyDateIso: "2026-11-12",
      }),
    );
    expect(res.status).toBe(400);
  });

  test("дата не YYYY-MM-DD — 400", async () => {
    const res = await R.pools.POST(
      postReq("http://localhost/api/pools", {
        code: "JOLDA-POOL-7KQ",
        cbm: 0.9,
        kg: 180,
        cargoClass: "textile",
        readyDateIso: "12.11.2026",
      }),
    );
    expect(res.status).toBe(400);
  });

  test("валидное вступление: она в пуле, участники выросли", async () => {
    // Прежде чем вступать — сколько было в первом пуле
    const before = await json(await R.pools.GET());
    const beforePool = (before.pools as Array<Record<string, unknown>>)[0];
    const beforeCount = (beforePool.members as unknown[]).length;
    const code = beforePool.code as string;

    const res = await R.pools.POST(
      postReq("http://localhost/api/pools", {
        code,
        cbm: 0.9,
        kg: 180,
        cargoClass: "textile",
        readyDateIso: "2026-11-12",
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    const pool = data.pool as Record<string, unknown>;
    expect(pool.myMemberId).not.toBeNull();
    expect((pool.members as unknown[]).length).toBe(beforeCount + 1);
  });

  test("повторное вступление в тот же пул — 409: одно место на демо-ключ", async () => {
    const board = await json(await R.pools.GET());
    const mine = (board.pools as Array<Record<string, unknown>>).find(
      (p) => p.myMemberId != null,
    );
    expect(mine).toBeDefined(); // она уже в пуле после прошлого теста
    const res = await R.pools.POST(
      postReq("http://localhost/api/pools", {
        code: mine!.code as string,
        cbm: 0.5,
        kg: 90,
        cargoClass: "textile",
        readyDateIso: "2026-11-13",
      }),
    );
    expect(res.status).toBe(409);
    expect((await json(res)).error).toContain("already");
  });
});

/* ─────────────────────────── /api/ai — валидация ───────────────────────── */

describe("api: ai — граница модели (без её вызова)", () => {
  test("extract: текст короче 3 символов — 400, модель не зовём", async () => {
    const res = await R.aiExtract.POST(
      postReq("http://localhost/api/ai/extract", { text: "аб" }),
    );
    expect(res.status).toBe(400);
  });

  test("extract: не-строка — 400", async () => {
    const res = await R.aiExtract.POST(
      postReq("http://localhost/api/ai/extract", { text: 42 }),
    );
    expect(res.status).toBe(400);
  });

  test("draft: неизвестный kind — 400 до всякой модели", async () => {
    const res = await R.aiDraft.POST(
      postReq("http://localhost/api/ai/draft", { kind: "poem", paragraph: "..." }),
    );
    expect(res.status).toBe(400);
  });

  test("jol: пустой вопрос — честный отказ без вызова модели", async () => {
    const res = await R.aiJol.POST(
      postReq("http://localhost/api/ai/jol", { question: "   ", context: "..." }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(false);
    expect(data.text).toBeNull();
  });

  test("explain: без shipment — 400", async () => {
    const res = await R.aiExplain.POST(
      postReq("http://localhost/api/ai/explain", { nope: true }),
    );
    expect(res.status).toBe(400);
  });
});

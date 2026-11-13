/**
 * Разрывы слоя «Попутчики»:
 *  - @/lib/pools-server не имел ни одного прямого теста: ensureSeeded,
 *    joinPool, leavePool, toPoolSpec, seedCapacityCbm покрывались только
 *    косвенно через /api/pools в api-routes;
 *  - POST /api/pools/members (выйти / подтвердить / снять подтверждение)
 *    не был покрыт вовсе — а на нём висит кнопка «Покинуть пул» в UI;
 *  - стык с движком: toPoolSpec → matchPool по настоящему сиду доски.
 *
 * Изоляция — как у files-pipeline: общая база api-tests.db, свой
 * force-reset в beforeAll, маршруты импортируются ПОСЛЕ env.
 */
process.env.DATABASE_URL = "file:/home/z/my-project/db/api-tests.db";

import { beforeAll, describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import path from "node:path";
import { NextRequest } from "next/server";
import poolsSeed from "@/data/pools.json";
import { matchPool } from "@/engine/pool";
import { getStory, storyToShipment } from "@/engine";

const TEST_DB = process.env.DATABASE_URL;
const ROOT = path.resolve(import.meta.dir, "../..");

const R = {
  members: {} as typeof import("@/app/api/pools/members/route"),
};
let S: typeof import("@/lib/pools-server");
let db: typeof import("@/lib/db")["db"];

beforeAll(async () => {
  execSync("bunx prisma db push --force-reset --skip-generate", {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: TEST_DB },
    stdio: "pipe",
  });
  S = await import("@/lib/pools-server");
  R.members = await import("@/app/api/pools/members/route");
  db = (await import("@/lib/db")).db;
});

/* ─────────────────── Хелперы ─────────────────── */

let ipSeq = 1;
function memberReq(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/pools/members", {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": `198.51.100.${(ipSeq++ % 250) + 1}`,
    },
  });
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

/** Свежая доска: сид из pools.json, моя строка уже в первом пуле. */
async function seededBoardWithMyRow() {
  await db.poolMember.deleteMany();
  await db.pool.deleteMany();
  await S.ensureSeeded();
  const board = await S.getPoolsWithMembers();
  const first = board[0];
  const joined = await S.joinPool(first.pool.code, {
    label: "Айгерим (демо)",
    cbm: 0.9,
    kg: 180,
    cargoClass: "textile",
    readyDateIso: "2026-11-12",
  });
  const mine = joined!.members.find((m) => m.userKey === S.DEMO_USER_KEY)!;
  return { board, first, mine };
}

/* ─────────────────── pools-server: сид и маппинг ─────────────────── */

describe("pools-server: сид доски", () => {
  test("ensureSeeded раскладывает демо-доску и идемпотентен", async () => {
    await db.poolMember.deleteMany();
    await db.pool.deleteMany();

    const first = await S.ensureSeeded();
    const again = await S.ensureSeeded();
    expect(first.length).toBeGreaterThanOrEqual(3);
    expect(again.length).toBe(first.length); // второй вызов ничего не добавил

    const membersTotal = await db.poolMember.count();
    const seedMembers = (poolsSeed as { pools: Array<{ members: unknown[] }> }).pools.reduce(
      (s, p) => s + p.members.length,
      0,
    );
    expect(membersTotal).toBe(seedMembers);

    // демо-участники пишутся без userKey: «Вы (Айгерим)» появляется после вступления
    const withKey = await db.poolMember.findFirst({ where: { userKey: { not: null } } });
    expect(withKey).toBeNull();
  });

  test("seedCapacityCbm — из того же сида, что и доска (одна точка правды)", () => {
    const seed = poolsSeed as { capacityCbm?: number };
    expect(S.seedCapacityCbm()).toBe(seed.capacityCbm ?? 68);
    expect(S.seedCapacityCbm()).toBe(68); // актуальное значение сида
  });

  test("DEMO_USER_KEY и метка — литералы (rename рвёт UI-подсветку)", () => {
    expect(S.DEMO_USER_KEY).toBe("demo-aigerim");
    expect(S.MY_MEMBER_LABEL).toBe("Вы (Айгерим)");
  });
});

describe("pools-server: toPoolSpec — строка БД → чистый тип движка", () => {
  test("поля переносятся, маршрут сужается, чужой класс груза падает в textile", async () => {
    const pool = await db.pool.create({
      data: {
        code: "SPEC-POOL-001",
        origin: "CN",
        cityRu: "Иу",
        routeId: "cn-truck",
        readyWindowDays: 7,
        demo: false,
      },
    });
    const ok = await db.poolMember.create({
      data: {
        poolId: pool.id,
        label: "Аня",
        cbm: 2.5,
        kg: 400,
        cargoClass: "textile",
        readyDateIso: "2026-11-12",
        optIn: true,
      },
    });
    const weird = await db.poolMember.create({
      data: {
        poolId: pool.id,
        label: "Бota",
        cbm: 1.5,
        kg: 200,
        cargoClass: "кварк-глюонная плазма", // вне списка классов
        readyDateIso: "2026-11-13",
        optIn: false,
      },
    });
    const spec = S.toPoolSpec(pool, [ok, weird]);
    expect(spec.code).toBe("SPEC-POOL-001");
    expect(spec.origin).toBe("CN");
    expect(spec.routeId).toBe("cn-truck");
    expect(spec.demo).toBe(false);
    expect(spec.readyWindowDays).toBe(7);
    expect(spec.cityRu).toBe("Иу");
    expect(spec.members.length).toBe(2);
    expect(spec.members[0]).toEqual({
      label: "Аня",
      cbm: 2.5,
      kg: 400,
      cargoClass: "textile",
      readyDateIso: "2026-11-12",
      optIn: true,
    });
    expect(spec.members[1].cargoClass).toBe("textile"); // мусорный класс не проходит в движок
  });

  test("not cn-truck → cn-rail: ж/д — маршрут по умолчанию для доски", async () => {
    const pool = await db.pool.create({
      data: { code: "SPEC-POOL-002", origin: "CN", cityRu: "Иу", routeId: "cn-rail", readyWindowDays: 5 },
    });
    const spec = S.toPoolSpec(pool, []);
    expect(spec.routeId).toBe("cn-rail");
  });
});

describe("pools-server: стык с движком — реальный сид доски", () => {
  test("toPoolSpec(7KQ) → matchPool(hoodies): совместим на 2026-11-11", async () => {
    await db.poolMember.deleteMany();
    await db.pool.deleteMany();
    await S.ensureSeeded();

    const board = await S.getPoolsWithMembers();
    const byCode = (code: string) => {
      const hit = board.find((b) => b.pool.code === code)!;
      return S.toPoolSpec(hit.pool, hit.members);
    };

    const ship = storyToShipment(getStory("hoodies")!);
    const m7kq = matchPool(ship, byCode("JOLDA-POOL-7KQ"), "2026-11-11");
    expect(m7kq.compatible).toBe(true);
    expect(m7kq.poolCode).toBe("JOLDA-POOL-7KQ");

    // продовольствие едет отдельно: X9T не подходит по классу груза
    const x9t = matchPool(ship, byCode("JOLDA-POOL-X9T"), "2026-11-11");
    expect(x9t.compatible).toBe(false);
  });
});

/* ─────────────────── pools-server: вступление и выход ─────────────────── */

describe("pools-server: joinPool / leavePool", () => {
  test("joinPool: неизвестный код — null, не исключение", async () => {
    await expect(S.joinPool("NOPE-POOL-42", {
      label: "Айгерим",
      cbm: 0.9,
      kg: 180,
      cargoClass: "textile",
      readyDateIso: "2026-11-12",
    })).resolves.toBeNull();
  });

  test("joinPool: счастливый путь — строка с userKey демо и optIn true", async () => {
    const { first, mine } = await seededBoardWithMyRow();
    expect(mine.optIn).toBe(true);
    expect(mine.userKey).toBe(S.DEMO_USER_KEY);
    expect(mine.label).toBe("Айгерим (демо)");
    const before = (await S.getPoolsWithMembers()).find((b) => b.pool.id === first.pool.id)!.members.length;
    expect(before).toBe(first.members.length + 1);
  });

  test("leavePool: неизвестный id — false; живой — true, строки нет", async () => {
    expect(await S.leavePool("ghost-member-id")).toBe(false);

    const { mine } = await seededBoardWithMyRow();
    expect(await S.leavePool(mine.id)).toBe(true);
    expect(await db.poolMember.findUnique({ where: { id: mine.id } })).toBeNull();
  });
});

/* ─────────────────── POST /api/pools/members ─────────────────── */

describe("api: pools/members — управление своим участником", () => {
  test("optin: подтверждение встаёт в строку", async () => {
    const { mine } = await seededBoardWithMyRow();
    await db.poolMember.update({ where: { id: mine.id }, data: { optIn: false } });

    const res = await R.members.POST(memberReq({ memberId: mine.id, action: "optin" }));
    expect(res.status).toBe(200);
    expect((await json(res)).ok).toBe(true);
    expect((await db.poolMember.findUnique({ where: { id: mine.id } }))!.optIn).toBe(true);
  });

  test("optout: подтверждение снимается", async () => {
    const { mine } = await seededBoardWithMyRow();

    const res = await R.members.POST(memberReq({ memberId: mine.id, action: "optout" }));
    expect(res.status).toBe(200);
    expect((await db.poolMember.findUnique({ where: { id: mine.id } }))!.optIn).toBe(false);
  });

  test("leave: кнопка «Покинуть пул» удаляет строку", async () => {
    const { mine } = await seededBoardWithMyRow();

    const res = await R.members.POST(memberReq({ memberId: mine.id, action: "leave" }));
    expect(res.status).toBe(200);
    expect((await json(res)).ok).toBe(true);
    expect(await db.poolMember.findUnique({ where: { id: mine.id } })).toBeNull();
  });

  test("неизвестный участник — 404", async () => {
    const res = await R.members.POST(memberReq({ memberId: "no-such-member", action: "leave" }));
    expect(res.status).toBe(404);
    expect((await json(res)).error).toBe("member not found");
  });

  test("чужая строка — 403, чужие демо-строки неприкосновенны", async () => {
    const { first } = await seededBoardWithMyRow();
    const alien = await db.poolMember.create({
      data: {
        poolId: first.pool.id,
        label: "Чужой участник",
        cbm: 1,
        kg: 100,
        cargoClass: "home",
        readyDateIso: "2026-11-14",
        optIn: true,
        userKey: "someone-else",
      },
    });
    const res = await R.members.POST(memberReq({ memberId: alien.id, action: "leave" }));
    expect(res.status).toBe(403);
    expect((await json(res)).error).toBe("not your member row");
    // строка цела
    expect(await db.poolMember.findUnique({ where: { id: alien.id } })).not.toBeNull();
    await db.poolMember.delete({ where: { id: alien.id } });
  });

  test("кривые тела — 400 с деталями, не 500", async () => {
    const badAction = await R.members.POST(
      memberReq({ memberId: "valid-member-id-1", action: "join" }),
    );
    expect(badAction.status).toBe(400);
    expect(((await json(badAction)).error as string)).toBe("bad payload");

    const noId = await R.members.POST(memberReq({ action: "leave" }));
    expect(noId.status).toBe(400);

    const shortId = await R.members.POST(memberReq({ memberId: "ab", action: "leave" }));
    expect(shortId.status).toBe(400);

    const res = new NextRequest("http://localhost/api/pools/members", {
      method: "POST",
      body: "{не json",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
    });
    // Битый JSON — честный 400 «bad json», как у соседних маршрутов
    // (исправлено после аудита: было 500 — валидационный слой един для всех).
    const broken = await R.members.POST(res);
    expect(broken.status).toBe(400);
    expect((await json(broken)).error).toBe("bad json");
  });
});

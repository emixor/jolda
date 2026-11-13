/**
 * Реестр проверенных фактов: JSON-форма, загрузчик и API.
 *
 * Изоляция: как и api-routes.test.ts, поднимаем СВОЮ базу
 * (db/facts-tests.db — отдельную от api-tests.db, чтобы параллельные
 * сьюты не перетирали друг друга), схему пушим prisma db push
 * --force-reset, маршрут и @/lib/db импортируем динамически ПОСЛЕ
 * подстановки DATABASE_URL — статический import обогнал бы env
 * и открыл бы чужую базу.
 *
 * Что проверяем:
 *  verified-facts.json — форма: ключи уникальны, категории из enum,
 *    у каждого факта http(s)-источник, ISO-дата, непустые поля;
 *  @/lib/facts — allFacts / factsByCategory / formatFactLineRu / sortFacts;
 *  /api/facts — полный список, фильтр по категории, сид в ReferenceFact,
 *    чтение из БД со второго вызова, фолбэк на JSON при падении БД.
 */
process.env.DATABASE_URL = "file:/home/z/my-project/db/facts-tests.db";

import { beforeAll, describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import path from "node:path";
import { NextRequest } from "next/server";
import factsJson from "@/data/verified-facts.json";
import {
  FACT_CATEGORIES,
  FACTS_AS_OF,
  allFacts,
  factByKey,
  factsByCategory,
  formatFactLineRu,
  sortFacts,
  type FactCategory,
  type VerifiedFact,
  type VerifiedFactsFile,
} from "@/lib/facts";

const TEST_DB = process.env.DATABASE_URL;
const ROOT = path.resolve(import.meta.dir, "../..");

const FILE = factsJson as VerifiedFactsFile;
const CATEGORIES = FACT_CATEGORIES as readonly string[];

// Маршрут и клиент подтягиваются в beforeAll — после env и пересоздания базы.
const R = {} as { facts: typeof import("@/app/api/facts/route") };
const DB = {} as { db: typeof import("@/lib/db").db };

function getReq(url: string): NextRequest {
  return new NextRequest(url, { method: "GET" });
}
async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

beforeAll(async () => {
  execSync("bunx prisma db push --force-reset --skip-generate", {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: TEST_DB },
    stdio: "pipe",
  });
  DB.db = (await import("@/lib/db")).db;
  R.facts = await import("@/app/api/facts/route");
});

/* ─────────────────── verified-facts.json: форма ─────────────────── */

describe("facts: JSON реестр — каждый факт с источником и датой", () => {
  test("верхний asOf — ISO-дата, фактов не меньше 25", () => {
    expect(FILE.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(FILE.facts.length).toBeGreaterThanOrEqual(25);
  });

  test("ключи уникальны и в kebab/dot-нотации", () => {
    const keys = FILE.facts.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(key).toMatch(/^[a-z0-9]+([.\-][a-z0-9]+)*$/);
    }
  });

  test("категории только из enum", () => {
    for (const f of FILE.facts) {
      expect(CATEGORIES).toContain(f.category);
    }
  });

  test("у каждого факта http(s)-источник, ISO asOf, непустые поля", () => {
    for (const f of FILE.facts) {
      expect(f.sourceUrl).toMatch(/^https?:\/\//);
      expect(f.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(f.labelRu.length).toBeGreaterThan(3);
      expect(f.value.length).toBeGreaterThan(0);
      expect(f.sourceName.length).toBeGreaterThan(2);
      expect(["KZ", "UZ", "CN", "EAEU", "CIS"]).toContain(f.countryCode);
    }
  });

  test("обязательные категории для демо JOLDA заполнены", () => {
    for (const cat of ["fx", "duty", "vat", "corridor", "fee", "certificate"] as FactCategory[]) {
      expect(factsByCategory(cat).length).toBeGreaterThan(0);
    }
    // Курсы-якоря: доллар-тенге и доллар-сум обязаны быть
    expect(factByKey("fx.usd-kzt")).toBeDefined();
    expect(factByKey("fx.usd-uzs")).toBeDefined();
    expect(factByKey("vat.kz.import")?.value).toContain("16");
  });
});

/* ─────────────────────── @/lib/facts: загрузчик ─────────────────────── */

describe("facts: загрузчик @/lib/facts", () => {
  test("allFacts возвращает копию всего реестра", () => {
    const facts = allFacts();
    expect(facts.length).toBe(FILE.facts.length);
    facts[0].value = "испорчено";
    expect(allFacts()[0].value).not.toBe("испорчено"); // копия, не ссылка
  });

  test("factsByCategory фильтрует строго по категории", () => {
    const fx = factsByCategory("fx");
    expect(fx.length).toBeGreaterThan(0);
    for (const f of fx) expect(f.category).toBe("fx");
    const corridors = factsByCategory("corridor");
    for (const f of corridors) expect(f.category).toBe("corridor");
    expect(fx.length + corridors.length).toBeLessThanOrEqual(FILE.facts.length);
  });

  test("formatFactLineRu — формат «Метка»: значение единица — источник, проверено DATE", () => {
    const fact = factByKey("fx.usd-kzt") as VerifiedFact;
    const line = formatFactLineRu(fact);
    expect(line).toContain(`«${fact.labelRu}»`);
    expect(line).toContain(`${fact.value} ${fact.unit}`);
    expect(line).toContain(fact.sourceName);
    expect(line).toContain(fact.asOf);
    expect(line.startsWith("«")).toBe(true);
  });

  test("sortFacts: категории в порядке реестра, внутри — по ключу", () => {
    const sorted = sortFacts([...allFacts()].reverse());
    const catIdx = (c: string) => CATEGORIES.indexOf(c);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      expect(catIdx(prev.category)).toBeLessThanOrEqual(catIdx(cur.category));
      if (prev.category === cur.category) {
        expect(prev.key.localeCompare(cur.key)).toBeLessThanOrEqual(0);
      }
    }
  });

  test("FACTS_AS_OF совпадает с файлом", () => {
    expect(FACTS_AS_OF).toBe(FILE.asOf);
  });
});

/* ───────────────────────── /api/facts: маршрут ───────────────────────── */

describe("api: facts — реестр с сидом и честным фолбэком", () => {
  test("GET: полный список, упорядочен по категории и ключу, никогда не 5xx", async () => {
    const res = await R.facts.GET(getReq("http://localhost/api/facts"));
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.asOf).toBe(FILE.asOf);
    const facts = data.facts as Array<Record<string, unknown>>;
    expect(facts.length).toBe(FILE.facts.length);
    // Первый вызов на пустой базе мог засеять — источник либо db, либо json
    expect(["db", "json"]).toContain(data.source);
    // Сортировка: категории по порядку реестра, внутри категории — по ключу
    for (let i = 1; i < facts.length; i++) {
      const prevCat = CATEGORIES.indexOf(facts[i - 1].category as string);
      const curCat = CATEGORIES.indexOf(facts[i].category as string);
      expect(prevCat).toBeLessThanOrEqual(curCat);
    }
  });

  test("GET ?category=fx: только курсы, ровно столько, сколько в реестре", async () => {
    const res = await R.facts.GET(getReq("http://localhost/api/facts?category=fx"));
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.category).toBe("fx");
    const facts = data.facts as Array<Record<string, unknown>>;
    expect(facts.length).toBe(factsByCategory("fx").length);
    for (const f of facts) expect(f.category).toBe("fx");
  });

  test("GET ?category=banana — 400, не 500", async () => {
    const res = await R.facts.GET(getReq("http://localhost/api/facts?category=banana"));
    expect(res.status).toBe(400);
    const data = await json(res);
    expect(data.ok).toBe(false);
  });

  test("сид: ReferenceFact заполнен, второй вызов читает из БД", async () => {
    const inDb = await DB.db.referenceFact.count();
    expect(inDb).toBe(FILE.facts.length); // первый GET засеял всю пачку

    const res = await R.facts.GET(getReq("http://localhost/api/facts"));
    const data = await json(res);
    expect(data.source).toBe("db"); // второй вызов — уже из БД
    const facts = data.facts as Array<Record<string, unknown>>;
    expect(facts.length).toBe(FILE.facts.length);
    // строки БД прошли полный круг: ключи совпали с реестром
    const jsonKeys = new Set(FILE.facts.map((f) => f.key));
    for (const f of facts) expect(jsonKeys.has(f.key as string)).toBe(true);
  });

  test("идемпотентность: повторный сид не плодит дубликаты", async () => {
    await R.facts.GET(getReq("http://localhost/api/facts"));
    const inDb = await DB.db.referenceFact.count();
    expect(inDb).toBe(FILE.facts.length);
    expect(new Set((await DB.db.referenceFact.findMany()).map((r) => r.key)).size).toBe(inDb);
  });

  test("фолбэк: БД кидает — отдаём JSON, не 5xx", async () => {
    const throwingDb = {
      referenceFact: {
        count: async () => {
          throw new Error("db down");
        },
        findMany: async () => {
          throw new Error("db down");
        },
        upsert: async () => {
          throw new Error("db down");
        },
      },
    };
    const result = await R.facts.fetchFacts(throwingDb);
    expect(result.source).toBe("json");
    expect(result.facts.length).toBe(FILE.facts.length);
    // и сортировка фолбэка тоже жива
    expect(result.facts[0].category).toBe("fx");
  });
});

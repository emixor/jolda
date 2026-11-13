import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  FACT_CATEGORIES,
  FACTS_AS_OF,
  allFacts,
  sortFacts,
  type FactCategory,
  type VerifiedFact,
} from "@/lib/facts";

export const dynamic = "force-dynamic";

/**
 * GET /api/facts — реестр проверенных фактов (курсы, ставки, коридоры).
 *
 * Правила:
 *  — источник правды — src/data/verified-facts.json (каждый факт с URL и датой);
 *  — при первом вызове факты засеиваются в таблицу ReferenceFact (upsert по key);
 *  — БД недоступна → честный фолбэк на JSON, никогда не 5xx;
 *  — ?category=fx|duty|vat|corridor|fee|certificate|note — фильтр; чужое — 400.
 */

/** Минимальный интерфейс Prisma-клиента — чтобы фолбэк можно было тестировать стабом. */
interface FactsDb {
  referenceFact: {
    count(): Promise<number>;
    findMany(): Promise<
      Array<{
        key: string;
        category: string;
        countryCode: string | null;
        labelRu: string;
        value: string;
        unit: string | null;
        sourceName: string;
        sourceUrl: string;
        asOf: string;
        noteRu: string | null;
      }>
    >;
    upsert(args: {
      where: { key: string };
      update: Record<string, unknown>;
      create: Record<string, unknown>;
    }): Promise<unknown>;
  };
}

function rowToFact(
  row: Awaited<ReturnType<FactsDb["referenceFact"]["findMany"]>>[number],
): VerifiedFact {
  return {
    key: row.key,
    category: row.category as FactCategory,
    countryCode: (row.countryCode ?? "KZ") as VerifiedFact["countryCode"],
    labelRu: row.labelRu,
    value: row.value,
    unit: row.unit ?? "",
    sourceName: row.sourceName,
    sourceUrl: row.sourceUrl,
    asOf: row.asOf,
    noteRu: row.noteRu ?? undefined,
  };
}

/**
 * Прочитать факты: из БД (с сидом при первом вызове), при любой ошибке — из JSON.
 * Экспортировано для теста фолбэка (передаём кидающий стаб).
 */
export async function fetchFacts(
  dbLike: FactsDb = db as unknown as FactsDb,
): Promise<{ facts: VerifiedFact[]; source: "db" | "json" }> {
  try {
    const count = await dbLike.referenceFact.count();
    if (count === 0) {
      for (const f of allFacts()) {
        await dbLike.referenceFact.upsert({
          where: { key: f.key },
          update: {
            category: f.category,
            countryCode: f.countryCode,
            labelRu: f.labelRu,
            value: f.value,
            unit: f.unit,
            sourceName: f.sourceName,
            sourceUrl: f.sourceUrl,
            asOf: f.asOf,
            noteRu: f.noteRu,
          },
          create: {
            key: f.key,
            category: f.category,
            countryCode: f.countryCode,
            labelRu: f.labelRu,
            value: f.value,
            unit: f.unit,
            sourceName: f.sourceName,
            sourceUrl: f.sourceUrl,
            asOf: f.asOf,
            noteRu: f.noteRu,
          },
        });
      }
    }
    const rows = await dbLike.referenceFact.findMany();
    if (rows.length === 0) {
      return { facts: sortFacts(allFacts()), source: "json" };
    }
    return { facts: sortFacts(rows.map(rowToFact)), source: "db" };
  } catch {
    // БД легла (нет таблицы, файл занят, диск отвалился) — отдаём JSON как есть.
    return { facts: sortFacts(allFacts()), source: "json" };
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const category = url.searchParams.get("category");

  if (category && !(FACT_CATEGORIES as readonly string[]).includes(category)) {
    return NextResponse.json(
      {
        ok: false,
        error: `unknown category '${category}'; allowed: ${FACT_CATEGORIES.join("|")}`,
      },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { facts, source } = await fetchFacts();
  const filtered = category ? facts.filter((f) => f.category === category) : facts;

  return NextResponse.json(
    {
      ok: true,
      asOf: FACTS_AS_OF,
      source,
      category: category ?? null,
      facts: filtered,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

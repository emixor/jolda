import factsFile from "@/data/verified-facts.json";

/**
 * Проверенные факты JOLDA: курсы, ставки, сроки коридоров.
 * Каждый факт приходит с источником и датой проверки — «Проверено:
 * НБК РК, 13.11.2026» вместо «где-то слышал». Данные только читаются.
 */

export type FactCategory =
  | "fx"
  | "duty"
  | "vat"
  | "corridor"
  | "fee"
  | "certificate"
  | "note";

export type FactCountryCode = "KZ" | "UZ" | "CN" | "EAEU" | "CIS";

export interface VerifiedFact {
  key: string;
  category: FactCategory;
  countryCode: FactCountryCode;
  labelRu: string;
  value: string;
  unit: string;
  sourceName: string;
  sourceUrl: string;
  asOf: string; // ISO-дата проверки
  noteRu?: string;
}

export interface VerifiedFactsFile {
  asOf: string;
  facts: VerifiedFact[];
}

const FILE = factsFile as VerifiedFactsFile;

export const FACT_CATEGORIES: readonly FactCategory[] = [
  "fx",
  "duty",
  "vat",
  "corridor",
  "fee",
  "certificate",
  "note",
] as const;

/** Дата общей сверки реестра (последний проход по источникам). */
export const FACTS_AS_OF: string = FILE.asOf;

/** Все факты реестра. Возвращает копии — потребитель не мутирует файл. */
export function allFacts(): VerifiedFact[] {
  return FILE.facts.map((f) => ({ ...f }));
}

/** Факты одной категории (fx | duty | vat | corridor | fee | certificate | note). */
export function factsByCategory(category: FactCategory): VerifiedFact[] {
  return FILE.facts.filter((f) => f.category === category).map((f) => ({ ...f }));
}

/** Факт по ключу (fx.usd-kzt, duty.eaeu.apparel-shock, …) или undefined. */
export function factByKey(key: string): VerifiedFact | undefined {
  const f = FILE.facts.find((x) => x.key === key);
  return f ? { ...f } : undefined;
}

/** Строка для интерфейса: «Метка»: значение единица — источник, проверено DATE. */
export function formatFactLineRu(fact: VerifiedFact): string {
  return `«${fact.labelRu}»: ${fact.value} ${fact.unit} — ${fact.sourceName}, проверено ${fact.asOf}`;
}

/**
 * Порядок категорий в выдаче API: сначала деньги (курсы), потом налоги,
 * потом коридоры и бумаги. Внутри категории — по ключу.
 */
export function sortFacts(facts: VerifiedFact[]): VerifiedFact[] {
  const order = new Map(FACT_CATEGORIES.map((c, i) => [c, i]));
  return [...facts].sort(
    (a, b) =>
      (order.get(a.category) ?? FACT_CATEGORIES.length) -
        (order.get(b.category) ?? FACT_CATEGORIES.length) ||
      a.key.localeCompare(b.key),
  );
}

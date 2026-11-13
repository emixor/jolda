/**
 * Чистая логика документных поверхностей — без React, тестируется bun:test.
 * Всё, что решает «как показать файл/факт», живёт здесь: компоненты только
 * рисуют. Импортируется и клиентом, и тестами; типы — из клиентских модулей.
 */
import type { FileDTO, FileDetailDTO } from "@/lib/files/types";
import type { VerifiedFact } from "@/lib/facts";
import type { ExtractDraft } from "@/engine/sanitize";
import { CATALOG } from "@/engine/data";
import type { DocsCopy } from "@/copy/docs";

/* ---------- Вскрытие: файл → текст счёта ---------- */

/** Что получилось из загруженного файла: готовый текст или честная причина. */
export interface InvoiceTextOutcome {
  text: string;
  ok: boolean;
  reason?: "empty" | "failed";
}

/**
 * Извлечённый текст файла → поле счёта на Вскрытии.
 * failed — конвейер не справился; empty — текста нет (молчание или скан).
 */
export function invoiceTextFromUpload(detail: FileDetailDTO): InvoiceTextOutcome {
  if (detail.status === "failed") {
    return { text: "", ok: false, reason: "failed" };
  }
  const text = typeof detail.extractedText === "string" ? detail.extractedText : "";
  if (text.trim().length === 0) {
    return { text: "", ok: false, reason: "empty" };
  }
  return { text, ok: true };
}

/* ---------- «Как считаем»: группировка и свёртка фактов ---------- */

/** Канонический порядок категорий в интерфейсе: деньги → налоги → коридоры → бумаги. */
export const DOCS_FACT_CATEGORY_ORDER: readonly string[] = [
  "fx",
  "vat",
  "duty",
  "corridor",
  "fee",
  "certificate",
  "note",
];

export interface FactGroup<T> {
  category: string;
  facts: T[];
}

/**
 * Факты по категориям в каноническом порядке (fx, vat, duty, corridor, fee,
 * certificate, note). Неизвестные категории — в конце, по алфавиту.
 * Порядок внутри категории сохраняется как пришёл.
 */
export function groupFacts<T extends { category: string }>(facts: readonly T[]): FactGroup<T>[] {
  const known = new Map<string, T[]>();
  const unknown = new Map<string, T[]>();
  for (const f of facts) {
    const cat = String(f.category ?? "");
    const bucket = DOCS_FACT_CATEGORY_ORDER.includes(cat) ? known : unknown;
    const list = bucket.get(cat);
    if (list) list.push(f);
    else bucket.set(cat, [f]);
  }
  const groups: FactGroup<T>[] = [];
  for (const cat of DOCS_FACT_CATEGORY_ORDER) {
    const list = known.get(cat);
    if (list && list.length > 0) groups.push({ category: cat, facts: list });
  }
  for (const cat of [...unknown.keys()].sort((a, b) => a.localeCompare(b))) {
    groups.push({ category: cat, facts: unknown.get(cat)! });
  }
  return groups;
}

/** Свернуть группу до первых max фактов; остаток — в счётчик «ещё N». */
export function collapseFacts<T>(facts: readonly T[], max = 3): { visible: T[]; hiddenCount: number } {
  const m = Math.max(0, Math.floor(max));
  return {
    visible: facts.slice(0, m),
    hiddenCount: Math.max(0, facts.length - m),
  };
}

/** Строка факта одним предложением: «Метка: 443.62 ₸ за $1 — Нацбанк РК, 2026-11-13». */
export function factRowLine(fact: {
  labelRu: string;
  value: string;
  unit?: string | null;
  sourceName: string;
  asOf: string;
}): string {
  const unit = fact.unit ? ` ${fact.unit}` : "";
  return `${fact.labelRu}: ${fact.value}${unit} — ${fact.sourceName}, ${fact.asOf}`;
}

/** Заголовок категории фактов по словарю; неизвестная категория — как пришла. */
export function factCategoryLabel(copy: DocsCopy, category: string): string {
  switch (category) {
    case "fx":
      return copy.factCatFx;
    case "vat":
      return copy.factCatVat;
    case "duty":
      return copy.factCatDuty;
    case "corridor":
      return copy.factCatCorridor;
    case "fee":
      return copy.factCatFee;
    case "certificate":
      return copy.factCatCertificate;
    case "note":
      return copy.factCatNote;
    default:
      return category;
  }
}

/* ---------- Архив: библиотека документов ---------- */

/** Библиотека файлов: новые сверху. Битые даты тонут вниз, не роняя сортировку. */
export function sortFilesForLibrary(files: readonly FileDTO[]): FileDTO[] {
  return [...files].sort((a, b) => {
    const ta = Date.parse(a.createdAt ?? "");
    const tb = Date.parse(b.createdAt ?? "");
    const va = Number.isFinite(ta) ? ta : 0;
    const vb = Number.isFinite(tb) ? tb : 0;
    return vb - va;
  });
}

/** ISO-дата → «13.11.2026». Не ISO — как есть (честнее, чем выдумывать). */
export function formatDateRu(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return iso ?? "";
  return `${m[3]}.${m[2]}.${m[1]}`;
}

/** Максимальная длина имени файла в вопросе Жолу — вопрос остаётся вопросом. */
const ASK_NAME_MAX = 80;

/** Payload события «jolda:ask» — точный контракт чата Жола. */
export function askEventPayload(file: FileDTO): { question: string; attachmentIds: string[] } {
  const trimmed = (file.filename ?? "").trim();
  const name = trimmed.length === 0 ? "файл" : trimmed.length > ASK_NAME_MAX ? `${trimmed.slice(0, ASK_NAME_MAX - 1)}…` : trimmed;
  return {
    question: `Что в файле «${name}»? Покажи ключевые суммы и на что смотреть`,
    attachmentIds: [file.id],
  };
}

/* ---------- Стол: ответ /api/ai/extract → безопасный черновик ---------- */

const CURRENCIES = ["KZT", "USD", "EUR", "CNY", "UZS"] as const;
const INCOTERMS = ["EXW", "FCA", "DAP"] as const;
const CERT_STATES = ["none", "promised", "verified"] as const;

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * Ответ /api/ai/extract → черновик только из известных полей. Санитайзер уже
 * работал на сервере — это второй рубеж: клиент доверяет лишь белому списку
 * (origin, pieces, chargeableKg, goodsValue, currency, unitPrice, incoterm,
 * originCert/originCertState, bazaarCeiling, catalogRowId) и валидирует типы.
 * Всё прочее — dutyPercent, vatRate, fx, неизвестные ключи — выбрасывается.
 */
export function draftFromExtractResponse(json: unknown): ExtractDraft {
  const out: ExtractDraft = {};
  if (typeof json !== "object" || json === null) return out;
  const draft = (json as { draft?: unknown }).draft;
  if (typeof draft !== "object" || draft === null) return out;
  const d = draft as Record<string, unknown>;

  if (d.origin === "CN" || d.origin === "UZ") out.origin = d.origin;
  const pieces = num(d.pieces);
  if (pieces != null && pieces >= 1) out.pieces = Math.min(1_000_000, Math.max(1, Math.round(pieces)));
  const kg = num(d.chargeableKg);
  if (kg != null && kg > 0) out.chargeableKg = Math.min(100_000, Math.max(0.1, Math.round(kg * 100) / 100));
  const goods = num(d.goodsValue);
  if (goods != null && goods >= 0) out.goodsValue = Math.min(1_000_000_000, Math.round(goods * 100) / 100);
  if (typeof d.currency === "string" && (CURRENCIES as readonly string[]).includes(d.currency)) {
    out.currency = d.currency as ExtractDraft["currency"];
  }
  const unitPrice = num(d.unitPrice);
  if (unitPrice != null && unitPrice >= 0) out.unitPrice = Math.min(100_000_000, Math.round(unitPrice * 100) / 100);
  if (typeof d.incoterm === "string" && (INCOTERMS as readonly string[]).includes(d.incoterm)) {
    out.incoterm = d.incoterm as ExtractDraft["incoterm"];
  }
  // Легаси-булево от модели: «сертификат есть» ≠ «проверен» — консервативно,
  // ровно как серверный санитайзер.
  if (d.originCert === true) out.originCertState = "promised";
  if (typeof d.originCertState === "string" && (CERT_STATES as readonly string[]).includes(d.originCertState)) {
    out.originCertState = d.originCertState as ExtractDraft["originCertState"];
  }
  const ceiling = num(d.bazaarCeiling);
  if (ceiling != null && ceiling >= 0) out.bazaarCeiling = Math.min(100_000_000, Math.round(ceiling));
  if (typeof d.catalogRowId === "string" && CATALOG.some((row) => row.id === d.catalogRowId)) {
    out.catalogRowId = d.catalogRowId;
  }
  return out;
}

/**
 * Текст файла для /api/ai/extract: маршрут режет длинные тексты (400),
 * поэтому честно обрезаем до лимита приёма — модель всё равно видит 6000.
 */
export function textForExtract(text: string, max = 8000): string {
  return text.length > max ? text.slice(0, max) : text;
}

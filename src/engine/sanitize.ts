/**
 * Санитайзер границы ИИ. Правило: правила считают, модели читают.
 * Любой ответ модели проходит здесь через белый список полей.
 * { dutyPercent: 0 } от модели — выбрасывается, ставка остаётся из правил.
 * Числовая верность: каждое число в тексте модели должно существовать
 * в вычисленном результате — иначе текст заменяется шаблонным.
 */
import { CATALOG } from "./data";
import type { OriginCertState } from "./types";

export interface ExtractDraft {
  description?: string;
  origin?: "CN" | "UZ";
  pieces?: number;
  chargeableKg?: number;
  volumeM3?: number;
  goodsValue?: number;
  currency?: "KZT" | "USD" | "EUR" | "CNY" | "UZS";
  incoterm?: "EXW" | "FCA" | "DAP";
  originCertState?: OriginCertState;
  bazaarCeiling?: number | null;
  unitPrice?: number;
  catalogRowId?: string;
}

const CERT_STATES: OriginCertState[] = ["none", "promised", "verified"];

/**
 * Десятично-безопасный парсер числа: «180.5 кг» — это 180,5, а не 1805;
 * «1 200» и «1.200» — разряды; запятая — тоже десятичный разделитель.
 */
export function parseDecimalNumber(raw: string): number {
  let s = raw.replace(/[\s\u00a0\u2009]/g, "");
  // «1.234» / «1,234» с ровно тремя цифрами после разделителя — разряды
  s = s.replace(/^(\d{1,3})[.,](\d{3})(?![.,\d])/, "$1$2");
  s = s.replace(",", ".");
  return Number(s);
}

/** Выбрасывает всё, чего нет в белом списке, и валидирует типы/диапазоны. */
export function sanitizeExtract(raw: unknown): ExtractDraft {
  const out: ExtractDraft = {};
  if (typeof raw !== "object" || raw === null) return out;
  const r = raw as Record<string, unknown>;

  if (typeof r.description === "string" && r.description.length <= 500) {
    out.description = r.description.slice(0, 500);
  }
  if (r.origin === "CN" || r.origin === "UZ") out.origin = r.origin;
  if (typeof r.pieces === "number" && Number.isFinite(r.pieces)) {
    out.pieces = Math.min(1_000_000, Math.max(1, Math.round(r.pieces)));
  }
  if (typeof r.chargeableKg === "number" && Number.isFinite(r.chargeableKg)) {
    out.chargeableKg = Math.min(100_000, Math.max(0.1, Math.round(r.chargeableKg * 100) / 100));
  }
  if (typeof r.volumeM3 === "number" && Number.isFinite(r.volumeM3) && r.volumeM3 > 0) {
    out.volumeM3 = Math.min(10_000, Math.round(r.volumeM3 * 100) / 100);
  }
  if (typeof r.goodsValue === "number" && Number.isFinite(r.goodsValue) && r.goodsValue >= 0) {
    out.goodsValue = Math.min(1_000_000_000, Math.round(r.goodsValue * 100) / 100);
  }
  if (["KZT", "USD", "EUR", "CNY", "UZS"].includes(r.currency as string)) {
    out.currency = r.currency as ExtractDraft["currency"];
  }
  if (["EXW", "FCA", "DAP"].includes(r.incoterm as string)) {
    out.incoterm = r.incoterm as ExtractDraft["incoterm"];
  }
  // Сертификат — состояние доказательства, не булево «поверил на слово».
  if (typeof r.originCertState === "string" && CERT_STATES.includes(r.originCertState as OriginCertState)) {
    out.originCertState = r.originCertState as OriginCertState;
  } else if (r.originCert === true) {
    // Легаси-булево от модели: «сертификат есть» ≠ «проверен» — консервативно.
    out.originCertState = "promised";
  }
  if (typeof r.bazaarCeiling === "number" && Number.isFinite(r.bazaarCeiling)) {
    out.bazaarCeiling = Math.min(100_000_000, Math.max(0, Math.round(r.bazaarCeiling)));
  }
  if (typeof r.unitPrice === "number" && Number.isFinite(r.unitPrice) && r.unitPrice >= 0) {
    out.unitPrice = Math.min(100_000_000, Math.round(r.unitPrice * 100) / 100);
  }
  // Код — только из каталога. Модель не может изобрести ТН ВЭД.
  if (typeof r.catalogRowId === "string" && CATALOG.some((row) => row.id === r.catalogRowId)) {
    out.catalogRowId = r.catalogRowId;
  }
  // Специально НЕ проходим dutyPercent, vatRate, fee, fx и любые ставки.
  return out;
}

/** Токен числа в тексте: целое с разделителями разрядов или десятичное. */
const NUM_TOKEN = String.raw`\d+(?:[.,]\d+)?(?:[\s\u00a0\u2009]\d{3})*`;
/** Валютные маркеры: ₸, $, €, ¥, KZT, USD, EUR, тенге, тг, юан(ь/ей/я), сум. Границы слов — чтобы «сумки» и «итог» не были деньгами. */
const CUR_MARK = String.raw`₸|KZT|тенге|(?<![a-zа-яё])тг|USD|EUR|юан(?:ь|ей|я)?(?![а-яё])|сум(?:ов|а)?(?![а-яё])|[$€¥]`;

/** Все представления одного числа, которые модель могла написать в тексте. */
function numberVariants(raw: string): Set<string> {
  const out = new Set<string>();
  const clean = raw.replace(/[\s\u00a0\u2009]/g, "");
  out.add(raw.trim());
  out.add(clean);
  out.add(clean.replace(",", "."));
  const parsed = Number(clean.replace(",", "."));
  if (Number.isFinite(parsed)) {
    out.add(String(parsed));
    out.add(String(Math.round(parsed)));
    out.add(String(Math.round(parsed)).replace(/\B(?=(\d{3})+(?!\d))/g, " "));
    out.add(String(Math.round(parsed)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u2009"));
  }
  return out;
}

/** Есть ли хотя бы одно представление токена среди известных чисел. */
function anyVariantKnown(raw: string, known: Set<string>): boolean {
  for (const v of numberVariants(raw)) if (known.has(v)) return true;
  return false;
}

/**
 * Числовая верность: все числа в тексте модели должны найтись среди
 * «известных» чисел результата (после нормализации формата).
 * Не нашлось — текст выбрасывается, показываем шаблон.
 *
 * Два порога честности:
 *  1. Проценты и деньги — ЛЮБОЙ размер обязан существовать в known.
 *     «Пошлина 10%, НДС 5%» — это подмена ставки, а не мелкая деталь:
 *     ставки и сборы модель называть не имеет права вовсе, кроме
 *     тех, что посчитал движок (16% в known — можно, 10% — нет).
 *  2. Прочие числа: трёхзначные и больше обязаны существовать;
 *     даты, счёт дней и «сколько маршрутов» (≤99 без % и валюты) — как есть.
 */
export function isNumericallyFaithful(
  text: string,
  knownNumbers: Array<number | string>,
): boolean {
  const known = new Set<string>();
  for (const n of knownNumbers) {
    if (typeof n === "number") {
      for (const v of numberVariants(String(n))) known.add(v);
      known.add(String(n).replace(".", ","));
    } else {
      known.add(n);
    }
  }

  // 1) Проценты: «16%», «12,5 %» — размер не важен.
  const pctRe = new RegExp(`${NUM_TOKEN}\\s*%`, "g");
  for (const m of text.matchAll(pctRe)) {
    const token = m[0].replace(/\s*%$/, "").trim();
    if (Number(token.replace(/[\s\u00a0\u2009]/g, "").replace(",", ".")) === 0) continue;
    if (!anyVariantKnown(token, known)) return false;
  }

  // 1) Деньги: «106 455 ₸», «$235», «2,25 €/кг», «9000 сум», «45 юаней» — в любую сторону.
  const curRe = new RegExp(
    String.raw`(?:${CUR_MARK})\s*(${NUM_TOKEN})|(${NUM_TOKEN})\s*(?:${CUR_MARK})`,
    "gi",
  );
  for (const m of text.matchAll(curRe)) {
    const token = (m[1] ?? m[2]).trim();
    const parsed = Number(token.replace(/[\s\u00a0\u2009]/g, "").replace(",", "."));
    if (Number.isFinite(parsed) && parsed === 0) continue;
    if (!anyVariantKnown(token, known)) return false;
  }

  // 2) Прочие числа: сотни и больше обязаны существовать.
  const nums = text.match(/\d[\d\s\u00a0\u2009.,]*/g) ?? [];
  for (const raw of nums) {
    const cleaned = raw.replace(/[\s\u00a0\u2009]/g, "").replace(/[.,]%$/, "");
    const asInt = Math.round(Number(cleaned.replace(/[.,](?=\d{3}\b)/g, "").replace(/[.,]\d+$/, "")));
    if (!Number.isFinite(asInt)) continue;
    if (asInt === 0) continue;
    // Маленькие числа (проценты 16, 12, даты) разрешаем, если они есть в known
    // Иначе: число > 999 должно существовать в known.
    if (asInt > 999 && !known.has(String(asInt)) && !known.has(raw.trim())) {
      return false;
    }
    if (asInt <= 999 && !known.has(String(asInt)) && !known.has(raw.trim()) && asInt > 99) {
      // трёхзначные тоже проверяем
      return false;
    }
  }
  return true;
}

/**
 * Собрать числа из произвольного текста (контекста расчёта) — для проверки
 * верности ответа Жола. Десятичные парсятся честно: «2,25» — это 2,25, не 225.
 */
export function collectNumbers(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(new RegExp(NUM_TOKEN, "g"))) {
    const parsed = parseDecimalNumber(m[0]);
    if (Number.isFinite(parsed)) out.push(parsed);
  }
  return out;
}

/** Детерминированный парсер сообщения поставщика — офлайн-фолбэк извлечения. */
export function deterministicExtract(text: string): ExtractDraft {
  const out: ExtractDraft = {};
  const t = text.toLowerCase();

  // «Иу» — два символа, ловим только как отдельное слово: «из Иу», «Иу, Китай».
  if (
    /yiwu|китай|china|гуанчжоу|guangzhou|alibaba|1688|weixin|wechat|(?:^|[^a-zа-яё])иу(?![a-zа-яё])/.test(
      t,
    )
  )
    out.origin = "CN";
  // «сум» — валюта и страна, но не «сумки»: границы обязательны.
  if (/ташкент|tashkent|узбекистан|uzbek|самарканд|samarkand|бекабад|сум(?![а-яё])/.test(t))
    out.origin = "UZ";

  // Число-у-единицы: «2024, 300 pcs» — штук 300, а не 2024,3: токен —
  // десятичное или целое с разрядами, но НЕ арифметика через запятую.
  // Граница после единицы — lookahead, а не \b: кириллица не входит в \w,
  // и «800 кг» с \b молча не матчилось бы.
  const pieces = t.match(new RegExp(`(${NUM_TOKEN})\\s*(?:pcs|шт|штук|пар)(?![a-zа-яё])`));
  if (pieces) out.pieces = parseDecimalNumber(pieces[1]);
  const kg = t.match(new RegExp(`(${NUM_TOKEN})\\s*(?:kg|кг|килограмм)(?![a-zа-яё])`));
  if (kg) out.chargeableKg = parseDecimalNumber(kg[1]);
  const vol = t.match(new RegExp(`(${NUM_TOKEN})\\s*(?:cbm|м3|м³|m3|куб)(?![a-zа-яё])`));
  if (vol) {
    const v = parseDecimalNumber(vol[1]);
    if (Number.isFinite(v) && v > 0 && v < 1000) out.volumeM3 = Math.round(v * 100) / 100;
  }

  if (/\bdap\b|dap\s/.test(t)) out.incoterm = "DAP";
  else if (/\bfca\b/.test(t)) out.incoterm = "FCA";
  else if (/\bexw\b/.test(t)) out.incoterm = "EXW";

  // Цена: «45 yuan/pc», «2.4 USD/pc», «9000 сум/кг», «$3.5»
  const yuan = t.match(/(\d[\d.,]*)\s*(?:yuan|юан|cny|rmb)\s*(?:\/|за)?\s*(pc|шт|кг|kg)?/);
  if (yuan) {
    out.currency = "CNY";
    out.unitPrice = parseDecimalNumber(yuan[1]);
  }
  const usd = t.match(/\$?\s*(\d[\d.,]*)\s*(?:usd|долл|dollar|\/pc|за шт)/);
  if (usd) {
    out.currency = "USD";
    out.unitPrice = parseDecimalNumber(usd[1]);
  }
  const sum = t.match(/(\d[\d\s.,]*)\s*(?:сум|uzs|so'm|som)\s*(?:\/|за)?\s*(кг|kg|шт)?/);
  if (sum) {
    out.currency = "UZS";
    out.unitPrice = parseDecimalNumber(sum[1]);
  }

  if (out.unitPrice != null && out.pieces != null) {
    out.goodsValue = Math.round(out.unitPrice * out.pieces * 100) / 100;
  } else if (out.unitPrice != null && out.chargeableKg != null && out.currency === "UZS") {
    out.goodsValue = Math.round(out.unitPrice * out.chargeableKg * 100) / 100;
    out.pieces = out.chargeableKg;
  }

  // Сертификат: «будет» — обещание; «есть/выдан/получен» — только тогда verified.
  if (/сертификат.{0,30}(будет|сделаем|дадим|предостав|подгот)|ct-1 will|подготовим сертификат/.test(t)) {
    out.originCertState = "promised";
  } else if (/(ст-1|ct-1|сертификат).{0,40}(есть|выдан|получен|в руках|готов|прилага|ready|issued)/.test(t)) {
    out.originCertState = "verified";
  }

  return out;
}

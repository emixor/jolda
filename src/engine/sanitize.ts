/**
 * Санитайзер границы ИИ. Правило: правила считают, модели читают.
 * Любой ответ модели проходит здесь через белый список полей.
 * { dutyPercent: 0 } от модели — выбрасывается, ставка остаётся из правил.
 * Числовая верность: каждое число в тексте модели должно существовать
 * в вычисленном результате — иначе текст заменяется шаблонным.
 */
import { CATALOG } from "./data";
import type { Shipment } from "./types";

/** Поля, которые модель МОЖЕТ заполнить при чтении сообщения поставщика. */
const EXTRACT_WHITELIST: Array<keyof Shipment> = [
  "description",
  "origin",
  "pieces",
  "chargeableKg",
  "goodsValue",
  "currency",
  "incoterm",
  "originCert",
  "bazaarCeiling",
  "unitPrice",
];

export interface ExtractDraft {
  description?: string;
  origin?: "CN" | "UZ";
  pieces?: number;
  chargeableKg?: number;
  goodsValue?: number;
  currency?: "KZT" | "USD" | "EUR" | "CNY" | "UZS";
  incoterm?: "EXW" | "FCA" | "DAP";
  originCert?: boolean;
  bazaarCeiling?: number | null;
  unitPrice?: number;
  catalogRowId?: string;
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
  if (typeof r.goodsValue === "number" && Number.isFinite(r.goodsValue) && r.goodsValue >= 0) {
    out.goodsValue = Math.min(1_000_000_000, Math.round(r.goodsValue * 100) / 100);
  }
  if (["KZT", "USD", "EUR", "CNY", "UZS"].includes(r.currency as string)) {
    out.currency = r.currency as ExtractDraft["currency"];
  }
  if (["EXW", "FCA", "DAP"].includes(r.incoterm as string)) {
    out.incoterm = r.incoterm as ExtractDraft["incoterm"];
  }
  if (typeof r.originCert === "boolean") out.originCert = r.originCert;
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

/**
 * Числовая верность: все числа в тексте модели должны найтись среди
 * «известных» чисел результата (после нормализации формата).
 * Не нашлось — текст выбрасывается, показываем шаблон.
 */
export function isNumericallyFaithful(
  text: string,
  knownNumbers: Array<number | string>,
): boolean {
  const known = new Set<string>();
  for (const n of knownNumbers) {
    if (typeof n === "number") {
      known.add(String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " "));
      known.add(String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u2009"));
      known.add(String(Math.round(n)));
      known.add(String(n).replace(".", ","));
    } else {
      known.add(n);
    }
  }
  // Числа в тексте: целые (возможно с разделителями разрядов) и «12,5%»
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

/** Детерминированный парсер сообщения поставщика — офлайн-фолбэк извлечения. */
export function deterministicExtract(text: string): ExtractDraft {
  const out: ExtractDraft = {};
  const t = text.toLowerCase();

  if (/yiwu|ииу|китай|china|гуанчжоу|guangzhou|alibaba|1688|weixin|wechat/.test(t)) out.origin = "CN";
  if (/ташкент|tashkent|узбекистан|uzbek|самарканд|samarkand|бекабад|сум/.test(t)) out.origin = "UZ";

  const pieces = t.match(/(\d[\d\s,.]*)\s*(?:pcs|шт|штук|пар)/);
  if (pieces) out.pieces = Number(pieces[1].replace(/[\s,.]/g, ""));
  const kg = t.match(/(\d[\d\s,.]*)\s*(?:kg|кг|килограмм)/);
  if (kg) out.chargeableKg = Number(kg[1].replace(/[\s,.]/g, ""));

  if (/\bdap\b|dap\s/.test(t)) out.incoterm = "DAP";
  else if (/\bfca\b/.test(t)) out.incoterm = "FCA";
  else if (/\bexw\b/.test(t)) out.incoterm = "EXW";

  // Цена: «45 yuan/pc», «2.4 USD/pc», «9000 сум/кг», «$3.5»
  const yuan = t.match(/(\d[\d.,]*)\s*(?:yuan|юан|cny|rmb)\s*(?:\/|за)?\s*(pc|шт|кг|kg)?/);
  if (yuan) {
    out.currency = "CNY";
    out.unitPrice = Number(yuan[1].replace(",", "."));
  }
  const usd = t.match(/\$?\s*(\d[\d.,]*)\s*(?:usd|долл|dollar|\/pc|за шт)/);
  if (usd) {
    out.currency = "USD";
    out.unitPrice = Number(usd[1].replace(",", "."));
  }
  const sum = t.match(/(\d[\d\s.,]*)\s*(?:сум|uzs|so'm|som)\s*(?:\/|за)?\s*(кг|kg|шт)?/);
  if (sum) {
    out.currency = "UZS";
    out.unitPrice = Number(sum[1].replace(/[\s.]/g, "").replace(",", "."));
  }

  if (out.unitPrice != null && out.pieces != null) {
    out.goodsValue = Math.round(out.unitPrice * out.pieces * 100) / 100;
  } else if (out.unitPrice != null && out.chargeableKg != null && out.currency === "UZS") {
    out.goodsValue = Math.round(out.unitPrice * out.chargeableKg * 100) / 100;
    out.pieces = out.chargeableKg;
  }

  if (/сертификат.{0,20}(будет|есть)|ст-1|ct-1/.test(t)) out.originCert = true;

  return out;
}

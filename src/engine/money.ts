/**
 * Деньги. Политика округления (одна, задокументированная, протестированная):
 * 1. Каждая строка конвертируется в тенге по курсу-допущению и округляется
 *    до целого тенге ОДИН раз — на уровне строки.
 * 2. Итоги = сумма уже округлённых строк. Никаких дробных хвостов.
 * 3. Полка за штуку = округление(итог / единицы) один раз. Не округлять дважды.
 * Внутри движка — только целые тенге. Float живёт один такт: до округления строки.
 */
import type { CurrencyCode, FxRates } from "./types";

/** Округление до целого тенге, .5 — вверх (бизнес-осторожно). */
export function roundKzt(x: number): number {
  return Math.round(x + Number.EPSILON);
}

export function convertToKzt(
  amount: number,
  currency: CurrencyCode,
  fx: FxRates,
): number {
  switch (currency) {
    case "KZT":
      return roundKzt(amount);
    case "USD":
      return roundKzt(amount * fx.usdKzt);
    case "EUR":
      return roundKzt(amount * fx.eurKzt);
    case "CNY":
      return roundKzt(amount * fx.cnyKzt);
    case "UZS":
      return roundKzt(amount * fx.uzsKzt);
    default:
      return roundKzt(amount);
  }
}

/** Курсы в тенге для любой валюты из наших пяти. */
export function rateToKzt(currency: CurrencyCode, fx: FxRates): number {
  switch (currency) {
    case "KZT":
      return 1;
    case "USD":
      return fx.usdKzt;
    case "EUR":
      return fx.eurKzt;
    case "CNY":
      return fx.cnyKzt;
    case "UZS":
      return fx.uzsKzt;
  }
}

/** Формат «12 500 ₸» — тонкие пробелы в разрядах. */
export function formatKzt(amount: number): string {
  const sign = amount < 0 ? "−" : "";
  const abs = Math.abs(Math.round(amount));
  const s = String(abs);
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += "\u2009"; // thin space
    out += s[i];
  }
  return `${sign}${out}\u00A0₸`;
}

/** Формат без знака валюты — для процентов и штук. */
export function formatNum(n: number): string {
  const s = String(Math.round(n));
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += "\u2009";
    out += s[i];
  }
  return out;
}

export function formatPct(x: number, digits = 1): string {
  const rounded = Math.round(x * 10 ** digits) / 10 ** digits;
  return `${rounded.toString().replace(".", ",")}%`;
}

/** FNV-1a 32-bit: детерминированный отпечаток обещания (не криптография — контрольная сумма). */
export function fingerprint(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

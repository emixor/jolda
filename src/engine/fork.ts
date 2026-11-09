/**
 * Развилка: кандидат-коды ТН ВЭД по прозрачному пересечению ключевых слов.
 * Модель может переупорядочить и объяснить, но НЕ вставить код, которого
 * нет в каталоге, и НЕ поменять ставки. Ничего не нашлось — просим выбрать
 * строку руками. Никогда не выдумываем 10-значный код.
 *
 * Все кандидаты считаются на ТАКОЙ ЖЕ таможенной стоимости, что и полка:
 * товар + доля фрахта до границы по авто-маршруту (+ страховка), по инкотерму.
 * Никаких фиксированных «306 USD» — при смене партии меняется и развилка.
 */
import { CATALOG, fxFromAssumptions, ASSUMPTIONS, declarationFeeKzt } from "./data";
import type { CatalogRow, Shipment } from "./types";
import { computeDuty } from "./duty";
import { computeVat } from "./vat";
import { estimateCustomsValue } from "./landed";

export interface ForkCandidate {
  row: CatalogRow;
  score: number;
  matchedKeywords: string[];
  dutyKzt: number;
  vatKzt: number;
  totalTaxKzt: number;
  deltaVsCheapestKzt: number;
  whyRu: string;
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9\s]/gi, " ");
}

function stem(word: string): string {
  // Лёгкое обрезание русских окончаний — без внешних библиотек.
  return word.replace(/(ами|ого|ому|ыми|ими|ая|ое|ые|ый|ий|ой|ом|ем|ам|ах|ов|ей|ии|ия|ью|я|ю|ь|и|ы|е|а|о|у)$/, "");
}

/** Прозрачный скор: пересечение ключевых слов описания и строки каталога. */
export function forkCandidates(shipment: Shipment, limit = 3): ForkCandidate[] {
  const descWords = normalize(shipment.description).split(/\s+/).filter(Boolean).map(stem);
  const fx = fxFromAssumptions();
  // ТС — как в движке: авто-маршрут, инкотерм партии, страховка, объёмный вес.
  const routeCv = estimateCustomsValue(shipment, "cn-truck", fx).cvKzt;

  const scored: ForkCandidate[] = [];
  for (const row of CATALOG) {
    const words = new Set(row.keywords.map((k) => stem(normalize(k))));
    words.add(stem(normalize(row.nameRu)));
    words.add(stem(normalize(row.nameKz)));
    const matched: string[] = [];
    let score = 0;
    for (const w of descWords) {
      for (const kw of words) {
        if (w.length >= 3 && (kw.startsWith(w) || w.startsWith(kw))) {
          score += 2;
          matched.push(w);
          break;
        }
      }
    }
    // Происхождение по умолчанию даёт маленький бонус — не решающий.
    if (row.originDefault === shipment.origin) score += 0.5;

    const duty = computeDuty(row, shipment.origin, shipment.originCertState, routeCv, shipment.chargeableKg, fx, ASSUMPTIONS.asOf);
    const vat = computeVat(row.vatRatePct, routeCv, duty.dutyKzt, 0, declarationFeeKzt());
    scored.push({
      row,
      score,
      matchedKeywords: [...new Set(matched)],
      dutyKzt: duty.dutyKzt,
      vatKzt: vat.vatKzt,
      totalTaxKzt: duty.dutyKzt + vat.vatKzt,
      deltaVsCheapestKzt: 0,
      whyRu: duty.appliedRateNote,
    });
  }

  // Кандидат обязан иметь реальное совпадение по слову (≥2). Бонус
  // происхождения сам по себе кандидатом не делает — для бессмысленного
  // текста развилка просит выбрать строку руками, а не выдумывает код.
  const relevant = scored
    .filter((c) => c.score >= 2)
    .sort((a, b) => b.score - a.score || a.totalTaxKzt - b.totalTaxKzt)
    .slice(0, limit);

  if (relevant.length === 0) return [];

  const cheapest = Math.min(...relevant.map((c) => c.totalTaxKzt));
  for (const c of relevant) c.deltaVsCheapestKzt = c.totalTaxKzt - cheapest;
  return relevant;
}

/**
 * «Красивый процент»: для одежды всегда показываем, сколько сэкономил бы
 * соблазнительный код с чистым процентом (например, «спортивная одежда» 10%).
 * Это не кандидат для выбора — это контраст для разговора с брокером.
 */
export function prettyPercentContrast(
  shipment: Shipment,
): { row: CatalogRow; totalTaxKzt: number; deltaKzt: number } | null {
  const current = CATALOG.find((r) => r.id === shipment.catalogRowId);
  if (!current || current.delayClass !== "textile" || current.duty.kind === "pct") {
    return null;
  }
  const contrast = CATALOG.find((r) => r.id === "sportswear");
  if (!contrast) return null;

  const fx = fxFromAssumptions();
  // ТС — как в движке: авто-маршрут, инкотерм партии, страховка, объёмный вес.
  const cv = estimateCustomsValue(shipment, "cn-truck", fx).cvKzt;
  const currentDuty = computeDuty(current, shipment.origin, shipment.originCertState, cv, shipment.chargeableKg, fx, ASSUMPTIONS.asOf);
  const contrastDuty = computeDuty(contrast, shipment.origin, shipment.originCertState, cv, shipment.chargeableKg, fx, ASSUMPTIONS.asOf);
  const currentVat = computeVat(current.vatRatePct, cv, currentDuty.dutyKzt, 0, declarationFeeKzt());
  const contrastVat = computeVat(contrast.vatRatePct, cv, contrastDuty.dutyKzt, 0, declarationFeeKzt());
  const currentTax = currentDuty.dutyKzt + currentVat.vatKzt;
  const contrastTax = contrastDuty.dutyKzt + contrastVat.vatKzt;
  if (contrastTax >= currentTax) return null;
  return { row: contrast, totalTaxKzt: contrastTax, deltaKzt: currentTax - contrastTax };
}

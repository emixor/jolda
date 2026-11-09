/**
 * НДС. Ставка — из строки каталога (обычно 16%, лекарства 5%).
 * База: ТС + пошлина + акциз + сбор за декларацию (ст. 466(1), правило
 * kz.vat.import_base). «Ложь старой таблицы»: дельта к миру 12% — точно
 * разница НДС, а не выдуманный процент от итога.
 */
import { RULES } from "@/data/rules";
import { roundKzt } from "./money";
import type { CatalogRow } from "./types";

export interface VatResult {
  vatKzt: number;
  baseKzt: number;
  ratePct: number;
  ghostVatKzt: number;
  ghostDeltaKzt: number;
  formulaRu: string;
  ghostFormulaRu: string;
}

export interface ResolvedVatRate {
  pct: number;
  ruleId: string;
  /** Ставка «другой таблицы» для честного сравнения: сегодня — старая 12%,
   *  в 2025 году — будущая 16%. Ложь — это когда веришь не тому окну. */
  ghostPct: number;
  ghostRuleId: string;
}

/** Ставка НДС — запись с окном действия, а не константа каталога.
 *  Каталог несёт СЕГОДНЯШНЮЮ ставку; «машина времени» (asOf) решает по датам
 *  правил: до 01.01.2026 — 12%, после — 16%. Фарма: 5% до 01.01.2027, потом 10%. */
export function resolveVatRatePct(row: CatalogRow, asOfIso: string): ResolvedVatRate {
  if (row.vatRatePct === RULES.vatStandard.value) {
    return asOfIso >= RULES.vatStandard.effectiveFrom
      ? { pct: 16, ruleId: RULES.vatStandard.id, ghostPct: RULES.vatOld.value, ghostRuleId: RULES.vatOld.id }
      : { pct: RULES.vatOld.value, ruleId: RULES.vatOld.id, ghostPct: RULES.vatStandard.value, ghostRuleId: RULES.vatStandard.id };
  }
  if (row.vatRatePct === RULES.vatPharma.value) {
    return asOfIso >= RULES.vatPharmaNext.effectiveFrom
      ? { pct: RULES.vatPharmaNext.value, ruleId: RULES.vatPharmaNext.id, ghostPct: RULES.vatPharma.value, ghostRuleId: RULES.vatPharma.id }
      : { pct: RULES.vatPharma.value, ruleId: RULES.vatPharma.id, ghostPct: RULES.vatPharmaNext.value, ghostRuleId: RULES.vatPharmaNext.id };
  }
  return { pct: row.vatRatePct, ruleId: "catalog", ghostPct: row.vatRatePct, ghostRuleId: "catalog" };
}

export interface VatOptions {
  /** Ставка «призрака» — таблица, которой верить нельзя (по умолчанию старая 12%). */
  ghostRatePct?: number;
  ghostNoteRu?: string;
}

export function computeVat(
  ratePct: number,
  customsValueKzt: number,
  dutyKzt: number,
  exciseKzt: number,
  declarationFeeKzt: number,
  options?: VatOptions,
): VatResult {
  const feeInBase = RULES.vatBaseIncludesFees.value === 1;
  const baseKzt =
    customsValueKzt + dutyKzt + exciseKzt + (feeInBase ? declarationFeeKzt : 0);
  const vatKzt = roundKzt((baseKzt * ratePct) / 100);

  const ghostRate = options?.ghostRatePct ?? RULES.vatOld.value; // 12
  const ghostVatKzt = roundKzt((baseKzt * ghostRate) / 100);
  const ghostDeltaKzt = vatKzt - ghostVatKzt;

  const feePart = feeInBase ? ` + сбор ${declarationFeeKzt} ₸` : "";
  const ghostSentence =
    options?.ghostNoteRu ??
    `В таблице 2025 года НДС был 12%: ${ghostVatKzt} ₸. Разница на этой партии: ${ghostDeltaKzt} ₸. Прошлогодняя таблица — не бесплатна.`;
  return {
    vatKzt,
    baseKzt,
    ratePct,
    ghostVatKzt,
    ghostDeltaKzt,
    formulaRu: `НДС = ${ratePct}% × (ТС ${customsValueKzt} + пошлина ${dutyKzt} + акциз ${exciseKzt}${feePart}) = ${vatKzt} ₸`,
    ghostFormulaRu: ghostSentence,
  };
}

/** EAEU-внутренний случай (для объяснения, не для маршрутов): НДС через 328.00 до 20-го следующего месяца. */
export const EAEU_VAT_NOTE =
  "Внутри ЕАЭС нет пошлины и нет сбора 25 950 ₸, но НДС 16% платится по форме 328.00 до 20-го числа месяца, следующего за принятием товара. Кто планирует китайские и еаэс-деньги одинаково — остается без денег.";

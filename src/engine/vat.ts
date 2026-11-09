/**
 * НДС. Ставка — из строки каталога (обычно 16%, лекарства 5%).
 * База: ТС + пошлина + акциз + сбор за декларацию (ст. 466(1), правило
 * kz.vat.import_base). «Ложь старой таблицы»: дельта к миру 12% — точно
 * разница НДС, а не выдуманный процент от итога.
 */
import { RULES } from "@/data/rules";
import { roundKzt } from "./money";

export interface VatResult {
  vatKzt: number;
  baseKzt: number;
  ratePct: number;
  ghostVatKzt: number;
  ghostDeltaKzt: number;
  formulaRu: string;
  ghostFormulaRu: string;
}

export function computeVat(
  ratePct: number,
  customsValueKzt: number,
  dutyKzt: number,
  exciseKzt: number,
  declarationFeeKzt: number,
): VatResult {
  const feeInBase = RULES.vatBaseIncludesFees.value === 1;
  const baseKzt =
    customsValueKzt + dutyKzt + exciseKzt + (feeInBase ? declarationFeeKzt : 0);
  const vatKzt = roundKzt((baseKzt * ratePct) / 100);

  const oldRate = RULES.vatOld.value; // 12
  const ghostVatKzt = roundKzt((baseKzt * oldRate) / 100);
  const ghostDeltaKzt = vatKzt - ghostVatKzt;

  const feePart = feeInBase ? ` + сбор ${declarationFeeKzt} ₸` : "";
  return {
    vatKzt,
    baseKzt,
    ratePct,
    ghostVatKzt,
    ghostDeltaKzt,
    formulaRu: `НДС = ${ratePct}% × (ТС ${customsValueKzt} + пошлина ${dutyKzt} + акциз ${exciseKzt}${feePart}) = ${vatKzt} ₸`,
    ghostFormulaRu: `В таблице 2025 года НДС был 12%: ${ghostVatKzt} ₸. Разница на этой партии: ${ghostDeltaKzt} ₸. Прошлогодняя таблица — не бесплатна.`,
  };
}

/** EAEU-внутренний случай (для объяснения, не для маршрутов): НДС через 328.00 до 20-го следующего месяца. */
export const EAEU_VAT_NOTE =
  "Внутри ЕАЭС нет пошлины и нет сбора 25 950 ₸, но НДС 16% платится по форме 328.00 до 20-го числа месяца, следующего за принятием товара. Кто планирует китайские и еаэс-деньги одинаково — остается без денег.";

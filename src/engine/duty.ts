/**
 * Пошлина. Ставки живут ТОЛЬКО в catalog.json + rules.ts.
 * Комбинированная ставка: duty = max(TS × %, €/кг × вес × курс).
 * Происхождение UZ + сертификат СТ-1 → 0% (ЗСТ СНГ, статус UNVERIFIED).
 * Модель не может подать сюда ставку — только эти файлы.
 */
import { RULES, isRuleActive } from "@/data/rules";
import type {
  CatalogRow,
  DutyResult,
  DutyWarning,
  FxRates,
  Origin,
} from "./types";
import { roundKzt } from "./money";

const EUR_SYMBOL = "€";

export function computeDuty(
  row: CatalogRow,
  origin: Origin,
  originCert: boolean,
  customsValueKzt: number,
  chargeableKg: number,
  fx: FxRates,
  asOfIso: string,
): DutyResult {
  const warnings: DutyWarning[] = [];
  const d = row.duty;
  const pct = d.adValoremPct ?? 0;

  // Фарма — вне объёма MVP: считаем, но честно предупреждаем.
  if (row.id === "medicine" || row.docs.includes("pharma-license")) {
    warnings.push({
      code: "PHARMA_OUT_OF_SCOPE",
      textRu:
        "Фарма — вне объёма MVP: нужна лицензия на импорт, серия, маркировка. Расчёт неполный.",
    });
  }

  // Тариф — это закон с окном действия, а не константа.
  if (row.validTo && asOfIso > row.validTo) {
    warnings.push({
      code: "TARIFF_EXPIRED",
      textRu: `Ставка по коду ${row.tnved} действовала до ${row.validTo}. Движок не применяет просроченную специфическую ставку молча — уточните новую у брокера.`,
    });
  }
  const tariffExpired = Boolean(row.validTo && asOfIso > row.validTo);

  // УЗбекистан + нулевая ставка по происхождению
  if (d.kind === "zero-with-origin") {
    if (origin === "UZ" && originCert) {
      return {
        dutyKzt: 0,
        kind: "zero-with-origin",
        appliedRateNote: `0% — ЗСТ СНГ, сертификат СТ-1 подтверждён. Источник: ${RULES.cisFtaUz.titleRu} (статус: не проверено по первоисточнику)`,
        formulaRu: `Пошлина = 0 ₸ — сертификат происхождения есть. НДС всё ещё платится.`,
        warnings,
      };
    }
    // Нет сертификата — резервный тариф (модель) + блокирующая позиция префлайта.
    const mfn = d.mfnAdValoremPct ?? 0;
    warnings.push({
      code: "NO_ORIGIN",
      textRu:
        "Нет сертификата происхождения — пошлина может стать ненулевой. Получите СТ-1 до выезда.",
    });
    const duty = roundKzt((customsValueKzt * mfn) / 100);
    return {
      dutyKzt: duty,
      kind: "zero-with-origin",
      appliedRateNote: `Без СТ-1: резервный тариф ${mfn}% (модель)`,
      formulaRu: `Пошлина = ТС ${customsValueKzt} ₸ × ${mfn}% = ${duty} ₸ (без сертификата; с СТ-1 было бы 0 ₸)`,
      warnings,
    };
  }

  // Китай: преференций нет — никогда. Это правило, а не настроение.
  if (origin === "CN") {
    warnings.push({
      code: "NO_PREFERENCE_CHINA",
      textRu:
        "Соглашение ЕАЭС–Китай тарифных преференций не даёт. Скидки по происхождению не будет.",
    });
  }

  if (d.kind === "pct") {
    const duty = roundKzt((customsValueKzt * pct) / 100);
    return {
      dutyKzt: duty,
      kind: "pct",
      appliedRateNote: `${pct}% от таможенной стоимости`,
      formulaRu: `Пошлина = ТС ${customsValueKzt} ₸ × ${pct}% = ${duty} ₸`,
      warnings,
    };
  }

  // Комбинированная ставка — сердце «шока apparel».
  if (d.kind === "combined") {
    const adValorem = roundKzt((customsValueKzt * pct) / 100);
    let specificEurPerKg = d.specificEurPerKg ?? 0;
    let specificNote = d.specificNote ?? "";
    if (tariffExpired) {
      // Просроченную специфическую ставку не применяем молча:
      // деградируем до адвалорной с видимым предупреждением.
      specificEurPerKg = 0;
      specificNote = "специфический минимум истёк — считаем только по проценту";
    }
    const specific = roundKzt(specificEurPerKg * chargeableKg * fx.eurKzt);
    const duty = Math.max(adValorem, specific);
    const isSpecific = specific > adValorem;
    return {
      dutyKzt: duty,
      kind: "combined",
      appliedRateNote: tariffExpired
        ? `${pct}% (минимум в евро просрочен — только процент)`
        : `${pct}% или ${EUR_SYMBOL}${specificEurPerKg.toFixed(2)}/кг — что больше`,
      formulaRu: isSpecific
        ? `Пошлина = max(${pct}% × ТС = ${adValorem} ₸; ${EUR_SYMBOL}${specificEurPerKg.toFixed(2)} × ${chargeableKg} кг × ${fx.eurKzt} = ${specific} ₸) = ${duty} ₸ — килограмм стоит дороже процента`
        : `Пошлина = max(${pct}% × ТС = ${adValorem} ₸; ${EUR_SYMBOL}${specificEurPerKg.toFixed(2)} × ${chargeableKg} кг × ${fx.eurKzt} = ${specific} ₸) = ${duty} ₸ — процент дороже килограмма`,
      warnings,
    };
  }

  return {
    dutyKzt: 0,
    kind: "pct",
    appliedRateNote: "ставка не задана",
    formulaRu: "Пошлина = 0",
    warnings,
  };
}

/** Священный пример для /method: комбинированная ставка на пальцах. */
export function sacredCombinedExample(fx: FxRates): {
  cvEur: number;
  kg: number;
  adValoremEur: number;
  specificEur: number;
  dutyEur: number;
} {
  const cvEur = 10000;
  const kg = 1000;
  const adValoremEur = cvEur * 0.15; // 1500
  const specificEur = 2.25 * kg; // 2250
  return {
    cvEur,
    kg,
    adValoremEur,
    specificEur,
    dutyEur: Math.max(adValoremEur, specificEur), // 2250
  };
}

/**
 * Пошлина. Ставки живут ТОЛЬКО в catalog.json + rules.ts.
 * Комбинированная ставка: duty = max(TS × %, €/кг × вес × курс).
 * Происхождение UZ + СТ-1 В РУКАХ И ПРОВЕРЕН → 0% (ЗСТ СНГ, статус UNVERIFIED).
 * «Сертификат будет» ≠ «сертификат есть»: обещанный сертификат не даёт 0% —
 * считаем резервным тарифом и показываем условную альтернативу.
 * Модель не может подать сюда ставку — только эти файлы.
 */
import { RULES } from "@/data/rules";
import type {
  CatalogRow,
  DutyResult,
  DutyWarning,
  FxRates,
  Origin,
  OriginCertState,
} from "./types";
import { roundKzt } from "./money";

const EUR_SYMBOL = "€";

export function computeDuty(
  row: CatalogRow,
  origin: Origin,
  originCertState: OriginCertState,
  customsValueKzt: number,
  actualKg: number,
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

  // Тариф — это закон с окном действия, а не константа. Проверяем обе границы.
  const notYet = Boolean(row.validFrom && asOfIso < row.validFrom);
  const expired = Boolean(row.validTo && asOfIso > row.validTo);
  if (expired) {
    warnings.push({
      code: "TARIFF_EXPIRED",
      textRu: `Ставка по коду ${row.tnved} действовала до ${row.validTo}. Движок не применяет просроченную специфическую ставку молча — уточните новую у брокера.`,
    });
  }
  if (notYet) {
    warnings.push({
      code: "TARIFF_NOT_YET",
      textRu: `Ставка по коду ${row.tnved} начинает действовать с ${row.validFrom}, а расчётная дата — ${asOfIso}. Специфический минимум не применяется — считаем только процентом.`,
    });
  }
  const specificBlocked = expired || notYet;

  // УЗбекистан + нулевая ставка по происхождению
  if (d.kind === "zero-with-origin") {
    if (origin === "UZ" && originCertState === "verified") {
      return {
        dutyKzt: 0,
        kind: "zero-with-origin",
        appliedRateNote: `0% — ЗСТ СНГ, сертификат СТ-1 получен и проверен. Источник: ${RULES.cisFtaUz.titleRu} (статус: не проверено по первоисточнику)`,
        formulaRu: `Пошлина = 0 ₸ — проверенный сертификат происхождения есть. НДС всё ещё платится.`,
        warnings,
      };
    }
    const mfn = d.mfnAdValoremPct ?? 0;
    const duty = roundKzt((customsValueKzt * mfn) / 100);
    // Предупреждение ветвится по происхождению: СТ-1 имеет смысл только для
    // товара, произведённого в СНГ. Китайский товар, купленный в Ташкенте,
    // под ЗСТ не подходит — и мы не советуем ему «получить СТ-1».
    if (origin !== "UZ") {
      warnings.push({
        code: "NO_ORIGIN",
        textRu:
          "Происхождение не подходит под ЗСТ СНГ: СТ-1 не даст 0% на товар, произведённый вне Содружества. Резервный тариф в расчёте.",
      });
    } else if (originCertState === "promised") {
      warnings.push({
        code: "NO_ORIGIN",
        textRu:
          "Сертификат ОБЕЩАН, но не получен: 0% даёт только проверенный СТ-1. Полка посчитана по резервному тарифу — получите и проверьте сертификат до выезда, снимете пошлину.",
      });
    } else {
      warnings.push({
        code: "NO_ORIGIN",
        textRu:
          "Нет сертификата происхождения — пошлина ненулевая. Получите и проверьте СТ-1 до выезда: он снимает пошлину.",
      });
    }
    return {
      dutyKzt: duty,
      kind: "zero-with-origin",
      appliedRateNote: `Резервный тариф ${mfn}% (модель): СТ-1 не проверен`,
      formulaRu:
        origin === "UZ"
          ? `Пошлина = ТС ${customsValueKzt} ₸ × ${mfn}% = ${duty} ₸ (сертификат не проверен; с проверенным СТ-1 было бы 0 ₸)`
          : `Пошлина = ТС ${customsValueKzt} ₸ × ${mfn}% = ${duty} ₸ (происхождение вне ЗСТ СНГ — преференции нет)`,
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
    if (specificBlocked) {
      // Ставку вне окна действия не применяем молча: деградируем до
      // адвалорной с видимым предупреждением.
      specificEurPerKg = 0;
    }
    const specific = roundKzt(specificEurPerKg * actualKg * fx.eurKzt);
    const duty = Math.max(adValorem, specific);
    const isSpecific = specific > adValorem;
    return {
      dutyKzt: duty,
      kind: "combined",
      appliedRateNote: specificBlocked
        ? `${pct}% (минимум в евро вне окна действия — только процент)`
        : `${pct}% или ${EUR_SYMBOL}${specificEurPerKg.toFixed(2)}/кг — что больше`,
      formulaRu: isSpecific
        ? `Пошлина = max(${pct}% × ТС = ${adValorem} ₸; ${EUR_SYMBOL}${specificEurPerKg.toFixed(2)} × ${actualKg} кг × ${fx.eurKzt} = ${specific} ₸) = ${duty} ₸ — килограмм стоит дороже процента. Пошлина по фактическому весу`
        : `Пошлина = max(${pct}% × ТС = ${adValorem} ₸; ${EUR_SYMBOL}${specificEurPerKg.toFixed(2)} × ${actualKg} кг × ${fx.eurKzt} = ${specific} ₸) = ${duty} ₸ — процент дороже килограмма`,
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

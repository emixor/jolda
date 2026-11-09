/**
 * Реестр нормативных правил с происхождением (provenance).
 * Движок читает ставки ТОЛЬКО отсюда. Модель не может их изменить.
 * Каждое правило: id, значение, период действия, источник, статус.
 */
import { getSource } from "./sources";

export type RuleStatus = "VERIFIED_PRIMARY" | "VERIFIED_SECONDARY" | "UNVERIFIED" | "STALE";

export interface Rule<T = number> {
  id: string;
  titleRu: string;
  value: T;
  unit: string;
  effectiveFrom: string;
  effectiveTo?: string;
  sourceId: string;
  status: RuleStatus;
  note?: string;
}

export const RULES = {
  vatStandard: {
    id: "kz.vat.standard",
    titleRu: "НДС на импорт, основная ставка",
    value: 16,
    unit: "%",
    effectiveFrom: "2026-01-01",
    sourceId: "tax-code-214",
    status: "VERIFIED_SECONDARY",
    note: "С 1 января 2026. До этого — 12%.",
  } as Rule,
  vatOld: {
    id: "kz.vat.old",
    titleRu: "НДС на импорт, старая ставка (для «лжи старой таблицы»)",
    value: 12,
    unit: "%",
    effectiveFrom: "2019-01-01",
    effectiveTo: "2025-12-31",
    sourceId: "tax-code-214",
    status: "VERIFIED_SECONDARY",
    note: "Ставка 2025 года. Показываем дельту: сколько теряет прошлогодняя таблица.",
  } as Rule,
  vatPharma: {
    id: "kz.vat.pharma",
    titleRu: "НДС на лекарства из перечня",
    value: 5,
    unit: "%",
    effectiveFrom: "2026-01-01",
    sourceId: "tax-code-214",
    status: "VERIFIED_SECONDARY",
    note: "5% в 2026, 10% с 2027. Перечень подтверждает брокер.",
  } as Rule,
  vatBaseIncludesFees: {
    id: "kz.vat.import_base",
    titleRu: "База НДС при импорте включает сбор за декларацию",
    value: 1,
    unit: "bool",
    effectiveFrom: "2026-01-01",
    sourceId: "tax-code-vat-base",
    status: "VERIFIED_SECONDARY",
    note: "База = ТС + пошлина + акциз + сборы (ст. 466(1)). Что именно из сборов входит — подтверждает брокер.",
  } as Rule,
  declarationFee: {
    id: "kz.customs.declaration_fee",
    titleRu: "Сбор за таможенное декларирование",
    value: 25950,
    unit: "₸",
    effectiveFrom: "2026-01-01",
    sourceId: "decree-171-fees",
    status: "VERIFIED_SECONDARY",
    note: "6 МРП × 4 325 ₸. Один сбор на декларацию, не зависит от стоимости.",
  } as Rule,
  declarationFee2025: {
    id: "kz.customs.declaration_fee.2025",
    titleRu: "Сбор за таможенное декларирование (окно 2025 года — для «машины времени»)",
    value: 23592,
    unit: "₸",
    effectiveFrom: "2025-01-01",
    effectiveTo: "2025-12-31",
    sourceId: "decree-171-fees",
    status: "VERIFIED_SECONDARY",
    note: "6 МРП × 3 932 ₸ (МРП 2025). Окно действия — для пересчёта партий 2025 года: правила — записи с датами, а не константы.",
  } as Rule,
  vatPharmaNext: {
    id: "kz.vat.pharma.2027",
    titleRu: "НДС на лекарства из перечня — 10% с 2027",
    value: 10,
    unit: "%",
    effectiveFrom: "2027-01-01",
    sourceId: "tax-code-214",
    status: "VERIFIED_SECONDARY",
    note: "Окно 2026 года — 5%; с 1 января 2027 — 10%. Граница для «тарифного обрыва» на фарме.",
  } as Rule,
  mrp2026: {
    id: "kz.mrp.2026",
    titleRu: "МРП 2026",
    value: 4325,
    unit: "₸",
    effectiveFrom: "2026-01-01",
    sourceId: "budget-2026-mrp",
    status: "VERIFIED_SECONDARY",
  } as Rule,
  apparelShockFrom: {
    id: "eaeu.apparel.from",
    titleRu: "Комбинированные ставки на одежду: начало действия",
    value: 20261101,
    unit: "дата",
    effectiveFrom: "2026-11-01",
    effectiveTo: "2027-09-30",
    sourceId: "eec-110-apparel",
    status: "VERIFIED_SECONDARY",
    note: "15% от ТС, но не менее €1,50–2,25/кг по кодам. Правило восьми дней от даты хакатона.",
  } as Rule,
  customsValueConstruction: {
    id: "eaeu.customs.value",
    titleRu: "Таможенная стоимость: товар + фрахт до границы ЕАЭС + страховка",
    value: 1,
    unit: "bool",
    effectiveFrom: "2018-01-01",
    sourceId: "eaeu-customs-value",
    status: "VERIFIED_SECONDARY",
    note: "Метод по стоимости сделки: ТС = цена товара + транспорт до места прибытия на таможенную территорию + страховка. Внутренняя доставка после очистки в ТС не входит.",
  } as Rule,
  cisFtaUz: {
    id: "cis.fta.uz",
    titleRu: "ЗСТ СНГ: Узбекистан, с сертификатом СТ-1 — 0%",
    value: 0,
    unit: "%",
    effectiveFrom: "2022-01-01",
    sourceId: "cis-fta-uz",
    status: "UNVERIFIED",
    note: "Только с сертификатом происхождения. Китайский товар, купленный в Ташкенте, НЕ подходит. Статус: не проверено по первоисточнику, брокер подтверждает.",
  } as Rule,
  chinaNoPreference: {
    id: "eaeu.pref.china",
    titleRu: "ЕАЭС–Китай: тарифных преференций нет",
    value: 0,
    unit: "bool",
    effectiveFrom: "2019-01-01",
    sourceId: "eaeu-china-no-pref",
    status: "VERIFIED_SECONDARY",
    note: "Китайская поставка скидки по преференции не даёт. Никогда.",
  } as Rule,
  nbkBaseRate: {
    id: "kz.deferral.rate",
    titleRu: "Базовая ставка НБК для расчёта отсрочки",
    value: 16.75,
    unit: "%",
    effectiveFrom: "2026-07-24",
    sourceId: "nbk-base-rate",
    status: "UNVERIFIED",
    note: "Ставка/360 за каждый день отсрочки. Всегда сверяйте текущую.",
  } as Rule,
  penaltyUnderpayment: {
    id: "kz.penalty",
    titleRu: "Штраф за недостоверное декларирование",
    value: 25,
    unit: "%",
    effectiveFrom: "2021-01-01",
    sourceId: "koap-551",
    status: "VERIFIED_SECONDARY",
    note: "25% от неуплаченного; 50% при повторе в течение года.",
  } as Rule,
} as const;

export type RuleId = keyof typeof RULES;

export function ruleSource(ruleId: RuleId) {
  const rule = RULES[ruleId];
  const source = getSource(rule.sourceId);
  return { rule, source };
}

/** Все правила, у которых окно действия не накрывает дату — со статусом STALE. */
export function isRuleActive(rule: Rule, dateIso: string): boolean {
  if (rule.effectiveFrom > dateIso) return false;
  if (rule.effectiveTo && rule.effectiveTo < dateIso) return false;
  return true;
}

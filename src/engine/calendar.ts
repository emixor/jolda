/**
 * Календарь и ловушка капитала: когда деньги реально уходят со счёта
 * и сколько дней они «спят». Плюс калькулятор отсрочки (золотые тесты:
 * 10 млн ₸ × 16,75%/360 × 30 дн = 139 583 ₸; × 180 дн = 837 500 ₸).
 */
import { ASSUMPTIONS } from "./data";
import { INCOTERMS } from "./incoterms";
import { getRoute } from "./data";
import { roundKzt } from "./money";
import type { RouteQuote, Shipment } from "./types";

export interface CalendarStop {
  key: string;
  labelRu: string;
  dayOffset: number;
  amountKzt: number;
  noteRu: string;
}

export interface TrapResult {
  daysToSell: number;
  trappedKzt: number;
  annualRatePct: number;
  formulaRu: string;
}

/** Три остановки кошелька: поставщик → граница (очистка) → склад.
 *  Сроки — от того же окна P10–P90, что и обещание клиенту. */
export function buildCalendar(shipment: Shipment, quote: RouteQuote): CalendarStop[] {
  const route = getRoute(quote.routeId);
  const inco = INCOTERMS[shipment.incoterm];
  const clearanceDay = Math.max(1, Math.ceil(quote.eta.p90Days - 1)); // очистка у границы перед последней милей
  const warehouseDay = Math.max(clearanceDay, Math.ceil(quote.eta.p90Days));
  const goodsKzt = quote.waterfall.find((l) => l.key === "goods")?.amountKzt ?? 0;
  const freightKzt = quote.waterfall.find((l) => l.key === "freight")?.includedInGoods
    ? 0
    : quote.freightKzt;

  const paySupplierDay = shipment.incoterm === "EXW" ? 0 : shipment.incoterm === "FCA" ? 2 : Math.max(0, clearanceDay - 1);

  return [
    {
      key: "supplier",
      labelRu: "Поставщику",
      dayOffset: paySupplierDay,
      amountKzt: goodsKzt + (inco.freightIncludedInGoods ? 0 : freightKzt),
      noteRu: `${inco.paySupplierMomentRu}. ${inco.warnRu ?? ""}`.trim(),
    },
    {
      key: "border",
      labelRu: "Пошлина + НДС + сбор (до выпуска)",
      dayOffset: clearanceDay,
      amountKzt: quote.dutyKzt + quote.vatKzt + quote.feeKzt,
      noteRu:
        "Платёж до выпуска: без него фура не тронется (ТК ЕАЭС ст. 136). Для товара из ЕАЭС был бы другой календарь — 328.00 до 20-го следующего месяца.",
    },
    {
      key: "warehouse",
      labelRu: "Брокер, терминал, последняя миля",
      dayOffset: warehouseDay,
      amountKzt:
        (quote.waterfall
          .filter(
            (l) =>
              !l.includedInGoods &&
              ["terminal", "queueIdle", "broker", "lastMile", "delayRisk", "spoilage"].includes(l.key),
          )
          .reduce((s, l) => s + l.amountKzt, 0)),
      noteRu: `День X — фура на складе, товар можно продавать. Маршрут: ${route.nameRu}`,
    },
  ];
}

export function computeTrap(
  shipment: Shipment,
  quote: RouteQuote,
  annualRatePct?: number,
): TrapResult {
  const rate = annualRatePct ?? ASSUMPTIONS.annualCapitalRatePct;
  const daysToSell = Math.round((quote.eta.p90Days + quote.eta.p10Days) / 2 * 10) / 10;
  const trapped = roundKzt((quote.totalKzt * rate) / 100 / 365 * daysToSell);
  return {
    daysToSell,
    trappedKzt: trapped,
    annualRatePct: rate,
    formulaRu: `Деньги спят: партия ${quote.totalKzt} ₸ × ${rate.toString().replace(".", ",")}% / 365 × ${daysToSell.toString().replace(".", ",")} дн (цент окна P10–P90) = ${trapped} ₸`,
  };
}

export interface DeferralResult {
  principalKzt: number;
  days: number;
  interestKzt: number;
  ratePct: number;
  formulaRu: string;
}

/** Отсрочка уплаты: до 30 дней с процентами (базовая ставка НБК / 360 в день). */
export function computeDeferral(principalKzt: number, days: number): DeferralResult {
  const ratePct = ASSUMPTIONS.deferral.nbkBaseRatePct;
  const basis = ASSUMPTIONS.deferral.dayCountBasis;
  const interest = roundKzt((principalKzt * ratePct) / 100 / basis * days);
  return {
    principalKzt,
    days,
    interestKzt: interest,
    ratePct,
    formulaRu: `${principalKzt.toLocaleString("ru-RU")} ₸ × ${ratePct.toString().replace(".", ",")}% / ${basis} × ${days} дн = ${interest.toLocaleString("ru-RU")} ₸`,
  };
}

/** До 6 месяцев без процентов — только по пяти основаниям ТК. Показываем факт, не фантазию. */
export function interestFreeNote(days: number): string {
  if (days <= ASSUMPTIONS.deferral.maxDaysWithInterest) {
    return `Отсрочка ${days} дн с процентами по базовой ставке.`;
  }
  if (days <= ASSUMPTIONS.deferral.interestFreeMaxDays) {
    return `${days} дн без процентов возможно только по одному из пяти оснований Таможенного кодекса. Проверьте, подходит ли ваше.`;
  }
  return `${days} дн — за пределами любой отсрочки.`;
}

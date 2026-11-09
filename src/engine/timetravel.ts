/**
 * Машина времени: правила — записи с датами, а не константы.
 *
 * Три вещи:
 *  1. ruleChangesFor — какие границы правил касаются этой строки каталога
 *     (НДС 12→16 с 01.01.2026, окно apparel-ставок 01.11.2026–30.09.2027, сбор).
 *  2. tariffCliff — «тарифный обрыв»: если окно прибытия P10–P90 НАКРЫВАЕТ
 *     границу правила, партия приезжает уже в другом правовом мире.
 *     Движок честно показывает дельту обеих сторон обрыва.
 *  3. replayPromise — «что изменилось и во сколько мне обошлось»: замороженное
 *     обещание против пересчёта по СЕГОДНЯШНИМ правилам и курсу. Это же
 *     дрейф-монитор: обещание не мёртвый текст, а живое обязательство.
 */
import { ASSUMPTIONS, CATALOG, getRoute, fxFromAssumptions } from "./data";
import { RULES } from "@/data/rules";
import { quoteFor, type LandedOverrides } from "./landed";
import { roundKzt } from "./money";
import type { CatalogRow, PromiseRecord, RouteQuote, Shipment } from "./types";

export interface RuleChange {
  dateIso: string;
  /** Что меняется — человекочитаемо. */
  whatRu: string;
  ruleId: string;
  impact: "duty" | "vat" | "fee";
}

/** Границы правил, которые касаются строки каталога. */
export function ruleChangesFor(row: CatalogRow): RuleChange[] {
  const out: RuleChange[] = [];
  // НДС: окно старой и новой ставки.
  out.push({
    dateIso: RULES.vatStandard.effectiveFrom,
    whatRu: `НДС на импорт ${RULES.vatOld.value}% → ${RULES.vatStandard.value}%`,
    ruleId: RULES.vatStandard.id,
    impact: "vat",
  });
  // Окно специфических ставок строки (apparel-шок и т.п.).
  if (row.validFrom) {
    out.push({
      dateIso: row.validFrom,
      whatRu: `Окно ставки по коду ${row.tnved}: специфический минимум начинает действовать`,
      ruleId: "eaeu.apparel.from",
      impact: "duty",
    });
  }
  if (row.validTo) {
    out.push({
      dateIso: addDays(row.validTo, 1),
      whatRu: `Окно ставки по коду ${row.tnved} закрывается — что дальше, решает ЕЭК`,
      ruleId: "eaeu.apparel.from",
      impact: "duty",
    });
  }
  // Сбор за декларацию (2025→2026).
  out.push({
    dateIso: RULES.declarationFee.effectiveFrom,
    whatRu: `Сбор за декларацию ${RULES.declarationFee2025.value.toLocaleString("ru-RU")} → ${RULES.declarationFee.value.toLocaleString("ru-RU")} ₸`,
    ruleId: RULES.declarationFee.id,
    impact: "fee",
  });
  // Фарма-граница 2027 — только для строк с льготной ставкой.
  if (row.vatRatePct === RULES.vatPharma.value) {
    out.push({
      dateIso: RULES.vatPharmaNext.effectiveFrom,
      whatRu: `НДС на лекарства из перечня ${RULES.vatPharma.value}% → ${RULES.vatPharmaNext.value}%`,
      ruleId: RULES.vatPharmaNext.id,
      impact: "vat",
    });
  }
  // Сортировка по дате; дубль-даты склеиваем (01.01.2026 = НДС и сбор).
  const sorted = out.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  return sorted;
}

export interface TariffCliff {
  /** Граница, которую накрывает окно прибытия. */
  dateIso: string;
  whatRu: string;
  ruleId: string;
  /** Полка до обрыва (asOf = накануне) и после (asOf = дата границы). */
  shelfBeforeKzt: number;
  shelfAfterKzt: number;
  deltaKzt: number;
  sentenceRu: string;
}

function addDays(dateIso: string, days: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Тарифный обрыв: окно прибытия P10–P90 (от asOf) накрывает границу правила,
 * влияющего на эту строку. Возвращаем обрыв с дельтой полки обеих сторон.
 */
export function tariffCliff(
  shipment: Shipment,
  quote: RouteQuote,
  overrides?: LandedOverrides,
): TariffCliff | null {
  const row = CATALOG.find((r) => r.id === shipment.catalogRowId);
  if (!row) return null;
  const asOf = overrides?.asOf ?? ASSUMPTIONS.asOf;
  const arrivalLow = addDays(asOf, Math.ceil(quote.eta.p10Days));
  const arrivalHigh = addDays(asOf, Math.ceil(quote.eta.p90Days));
  if (arrivalHigh <= asOf) return null;

  const changes = ruleChangesFor(row).filter((ch) => {
    const d = ch.dateIso;
    return d > asOf && d >= arrivalLow && d <= arrivalHigh;
  });
  if (changes.length === 0) return null;
  // Ближайшая граница внутри окна — та, что раньше.
  const cliff = changes[0];

  const fx = { ...fxFromAssumptions(), ...(overrides?.fx ?? {}) };
  const before = quoteFor(shipment, quote.routeId, fx, {
    ...(overrides ?? {}),
    asOf: addDays(cliff.dateIso, -1),
  });
  const after = quoteFor(shipment, quote.routeId, fx, {
    ...(overrides ?? {}),
    asOf: cliff.dateIso,
  });
  const delta = after.shelfCostPerUnit - before.shelfCostPerUnit;
  const dir = delta > 0 ? "дороже" : delta < 0 ? "дешевле" : "без изменений";
  return {
    ...cliff,
    shelfBeforeKzt: before.shelfCostPerUnit,
    shelfAfterKzt: after.shelfCostPerUnit,
    deltaKzt: delta,
    sentenceRu: `Тарифный обрыв ${cliff.dateIso}: ${cliff.whatRu.toLowerCase()}. Окно прибытия ${quote.eta.p10Days}–${quote.eta.p90Days} дн накрывает границу — после неё полка ${dir} на ${Math.abs(delta).toLocaleString("ru-RU")} ₸. Успеть до — или пересчитать после.`,
  };
}

export interface ReplayLineDiff {
  key: string;
  labelRu: string;
  frozenKzt: number;
  nowKzt: number;
  diffKzt: number;
}

export type DriftStatus = "OK" | "AT_RISK" | "DEAD";

export interface ReplayResult {
  status: DriftStatus;
  shelfFrozenKzt: number;
  shelfNowKzt: number;
  /** Дрейф полки, % (положительный = дороже). */
  driftPct: number;
  verdictFrozen: string;
  verdictNow: string;
  lines: ReplayLineDiff[];
  sentenceRu: string;
}

/** Пересчёт замороженного обещания по текущим правилам и курсу (дрейф-монитор). */
export function replayPromise(
  promise: PromiseRecord,
  opts?: { fxNow?: Partial<typeof ASSUMPTIONS.fx>; asOfNow?: string },
): ReplayResult {
  const asOfNow = opts?.asOfNow ?? ASSUMPTIONS.asOf;
  const fx = { ...fxFromAssumptions(), ...(opts?.fxNow ?? {}) };
  const now = quoteFor(promise.shipment, promise.routeId, fx, { asOf: asOfNow });
  const route = getRoute(promise.routeId);

  const line = (key: string, labelRu: string, frozen: number, nowV: number): ReplayLineDiff => ({
    key,
    labelRu,
    frozenKzt: frozen,
    nowKzt: nowV,
    diffKzt: nowV - frozen,
  });

  const lines: ReplayLineDiff[] = [
    line("freight", "Фрахт", promise.freightKzt, now.freightKzt),
    line("duty", "Пошлина", promise.dutyKzt, now.dutyKzt),
    line("vat", "НДС", promise.vatKzt, now.vatKzt),
    line("fee", "Сбор", promise.feeKzt, now.feeKzt),
    line("terminal", "Терминал", promise.terminalKzt, now.terminalKzt),
    line("broker", "Брокер", promise.brokerKzt, now.brokerKzt),
    line("lastMile", "Последняя миля", promise.lastMileKzt, now.lastMileKzt),
  ];

  const shelfNow = now.shelfCostPerUnit;
  const driftPct =
    promise.shelfCostPerUnit > 0
      ? roundKzt(((shelfNow - promise.shelfCostPerUnit) / promise.shelfCostPerUnit) * 1000) / 10
      : 0;

  const verdictRank: Record<string, number> = { BURN: 0, NO_SELL: 1, TIGHT: 2, SELLS: 3 };
  const frozenRank = verdictRank[promiseVerdict(promise)] ?? 1;
  const nowRank = verdictRank[now.verdict] ?? 1;

  let status: DriftStatus;
  if (nowRank < frozenRank) status = "DEAD";
  else if (Math.abs(driftPct) > 3) status = "AT_RISK";
  else status = "OK";

  const dir = driftPct > 0 ? "дороже" : driftPct < 0 ? "дешевле" : "не изменилась";
  const statusRu =
    status === "OK"
      ? "Обещание в силе: дрейф в пределах трёх процентов."
      : status === "AT_RISK"
        ? `Обещание ПОД УГРОЗОЙ: полка стала ${dir} на ${Math.abs(driftPct).toString().replace(".", ",")}%.`
        : "Обещание УМЕРЛО: вердикт упал. Звоните клиенту до того, как он узнает сам.";

  return {
    status,
    shelfFrozenKzt: promise.shelfCostPerUnit,
    shelfNowKzt: shelfNow,
    driftPct,
    verdictFrozen: promiseVerdict(promise),
    verdictNow: now.verdict,
    lines,
    sentenceRu: `${statusRu} Пересчёт по правилам на ${asOfNow} (${route.nameRu}): себестоимость полки ${promise.shelfCostPerUnit.toLocaleString("ru-RU")} → ${shelfNow.toLocaleString("ru-RU")} ₸.`,
  };
}

/** Вердикт обещания на момент заморозки: та же логика, что verdictFor движка —
 *  сравнивается ЦЕНА С МАРЖОЙ (suggested), а не клампнутая в потолок клиентская:
 *  клиентская 7 100 при потолке 7 100 не делает обещание «ПРОДАЁТСЯ», если
 *  честная цена с маржой была 7 333 — оно было ВПРИТЫК, и дрейф сравнивает
 *  с ним же. */
function promiseVerdict(p: PromiseRecord): string {
  const ceiling = p.shipment.bazaarCeiling;
  if (ceiling == null || ceiling <= 0) return "SELLS";
  if (p.suggestedPrice <= ceiling) return "SELLS";
  if (p.suggestedPrice <= ceiling * 1.05) return "TIGHT";
  return "NO_SELL";
}

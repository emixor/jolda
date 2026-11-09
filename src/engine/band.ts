/**
 * Полоса цены: P10/P50/P90 себестоимости полки и «безопасная цена».
 *
 * Монте-Карло гоняет ТОТ ЖЕ движок (quoteFor без ETA): в каждом прогоне
 * варьируются курс (±3,5%), перевес партии (0…+12%), контейнерная вилка
 * терминала (равномерно на доле партии) и очередь (для UZ-поста).
 * Ставки-правила (пошлина, НДС, сбор) НЕ варьируются — они не случайны,
 * они записаны с окнами действия. Варьируем только то, что реально плавает.
 *
 * Детерминизм: сид из маршрута + партии. Два вызова = одинаковая полоса.
 * Нулевая ширина всех источников = точечная оценка (P10 = P50 = P90).
 */
import { ASSUMPTIONS, fxFromAssumptions, getPost, getRoute } from "./data";
import { quoteFor, verdictFor, type LandedOverrides } from "./landed";
import { makePrng, normalFrom } from "./montecarlo";
import { roundKzt } from "./money";
import type { FxRates, RouteId, Shipment, Verdict } from "./types";

export interface ShelfBand {
  routeId: RouteId;
  runs: number;
  /** P10/P50/P90 себестоимости полки, ₸/ед. */
  p10Kzt: number;
  p50Kzt: number;
  p90Kzt: number;
  /** Точечная оценка (без вариации) — чтобы видеть, где центр. */
  pointKzt: number;
  /** Безопасная цена = P90 полка × (1 + маржа): цитата, которая выживает
   *  в 9 случаях из 10 по нашим же допущениям. */
  safePriceKzt: number;
  /** Цена с маржой от P50 и P90 — вердикты в обоих мирах. */
  verdictAtP50: Verdict;
  verdictAtP90: Verdict;
  verdictAtP50ReasonRu: string;
  verdictAtP90ReasonRu: string;
  sentenceRu: string;
}

export interface BandSources {
  /** σ курса USD/₸, % (по умолчанию 3,5). */
  fxSigmaPct?: number;
  /** σ курса CNY/₸, % (по умолчанию 3,5). */
  cnySigmaPct?: number;
  /** Максимум перевеса партии, % (по умолчанию 12). */
  weightOveragePct?: number;
  /** Варьировать ли контейнерную вилку терминала (по умолчанию да). */
  terminalVary?: boolean;
  /** Варьировать ли очередь на посту (по умолчанию да). */
  queueVary?: boolean;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)));
  return sorted[idx];
}

/** Главная функция: партия + маршрут → полоса полки P10/P50/P90. */
export function monteCarloShelf(
  shipment: Shipment,
  routeId: RouteId,
  overrides?: LandedOverrides,
  opts?: { runs?: number; sources?: BandSources },
): ShelfBand {
  const runs = opts?.runs ?? 1200;
  const fxSigma = (opts?.sources?.fxSigmaPct ?? 3.5) / 100;
  const cnySigma = (opts?.sources?.cnySigmaPct ?? 3.5) / 100;
  const overageMax = (opts?.sources?.weightOveragePct ?? 12) / 100;
  const terminalVary = opts?.sources?.terminalVary ?? true;
  const queueVary = opts?.sources?.queueVary ?? true;
  const route = getRoute(routeId);
  const baseFx = { ...fxFromAssumptions(), ...(overrides?.fx ?? {}) };

  const seedKey = `band:${routeId}:${shipment.catalogRowId}:${shipment.pieces}:${shipment.chargeableKg}:${shipment.storyId ?? "x"}`;
  const rnd = makePrng(seedKey);

  const point = quoteFor(shipment, routeId, baseFx, overrides, { skipEta: true });

  // Контейнерная вилка терминала (только range-терминал — Достык).
  const isRangeTerminal = route.terminal.kind === "range";
  const perConsignmentUsd = route.terminal.perConsignmentUsd ?? 0;
  const containerCbm = route.terminal.containerCbm ?? 68;
  const share =
    shipment.volumeM3 != null && shipment.volumeM3 > 0
      ? Math.min(1, shipment.volumeM3 / containerCbm)
      : 1;

  const samples: number[] = new Array(runs);
  for (let i = 0; i < runs; i++) {
    const fx: FxRates = {
      ...baseFx,
      usdKzt: normalFrom(rnd, baseFx.usdKzt, baseFx.usdKzt * fxSigma),
      cnyKzt: normalFrom(rnd, baseFx.cnyKzt, baseFx.cnyKzt * cnySigma),
      eurKzt: normalFrom(rnd, baseFx.eurKzt, baseFx.eurKzt * fxSigma),
      uzsKzt: baseFx.uzsKzt,
    };
    // Перевес: правый хвост — вес редко приходит меньше обещанного.
    const overage = 1 + triangularRight(rnd, 0, overageMax);
    const varied: Shipment = {
      ...shipment,
      chargeableKg: Math.round(shipment.chargeableKg * overage * 100) / 100,
      volumeM3:
        shipment.volumeM3 != null && shipment.volumeM3 > 0
          ? Math.round(shipment.volumeM3 * overage * 100) / 100
          : shipment.volumeM3,
    };
    const runOverrides: LandedOverrides = { ...(overrides ?? {}), fx };
    // Контейнерная лотерея: терминал гуляет по вилке на ДОЛЕ партии.
    if (isRangeTerminal && overrides?.railTerminalUsd == null) {
      const containerFee = terminalVary
        ? perConsignmentUsd + share * uniform(rnd, route.terminal.minUsd ?? 90, route.terminal.maxUsd ?? 235)
        : perConsignmentUsd + share * (route.terminal.maxUsd ?? 235); // как в точечной оценке (верх вилки)
      runOverrides.railTerminalUsd = Math.round(containerFee * 100) / 100;
    }
    // Очередь (UZ): равномерно внутри сегодняшней вилки поста — из данных поста.
    if (
      route.terminal.kind === "queue" &&
      queueVary &&
      overrides?.queueHoursHighOverride == null &&
      routeId === "uz-truck"
    ) {
      const post = getPost(shipment.uzPostId ?? route.defaultPostId ?? "konysbayeva");
      const qRange = post?.queueHoursRange ?? [24, 60];
      runOverrides.queueHoursHighOverride = Math.round(uniform(rnd, qRange[0], qRange[1]));
    }
    const q = quoteFor(varied, routeId, fx, runOverrides, { skipEta: true });
    samples[i] = q.shelfCostPerUnit;
  }
  samples.sort((a, b) => a - b);

  const p10 = percentile(samples, 0.1);
  const p50 = percentile(samples, 0.5);
  const p90 = percentile(samples, 0.9);
  const marginPct = shipment.targetMarginPct;
  const suggestedAtP50 = roundKzt(p50 * (1 + marginPct / 100));
  const suggestedAtP90 = roundKzt(p90 * (1 + marginPct / 100));
  const v50 = verdictFor(suggestedAtP50, shipment.bazaarCeiling, marginPct, false, point.units);
  const v90 = verdictFor(suggestedAtP90, shipment.bazaarCeiling, marginPct, false, point.units);

  const verdictRu: Record<Verdict, string> = {
    SELLS: "ПРОДАЁТСЯ",
    TIGHT: "ВПРИТЫК",
    NO_SELL: "НЕ ПРОДАЁТСЯ",
    BURN: "СГОРИТ",
  };
  const sentenceRu =
    v50.verdict === v90.verdict
      ? `Полоса ${p10.toLocaleString("ru-RU")}–${p90.toLocaleString("ru-RU")} ₸ (медиана ${p50.toLocaleString("ru-RU")}): вердикт «${verdictRu[v50.verdict]}» держится даже на P90.`
      : `Полоса ${p10.toLocaleString("ru-RU")}–${p90.toLocaleString("ru-RU")} ₸ (медиана ${p50.toLocaleString("ru-RU")}). На медиане — «${verdictRu[v50.verdict]}», на P90 (плохой месяц: курс, перевес, терминал) — «${verdictRu[v90.verdict]}». Безопасная цена от P90: ${roundKzt(p90 * (1 + marginPct / 100)).toLocaleString("ru-RU")} ₸.`;

  return {
    routeId,
    runs,
    p10Kzt: p10,
    p50Kzt: p50,
    p90Kzt: p90,
    pointKzt: point.shelfCostPerUnit,
    safePriceKzt: roundKzt(p90 * (1 + marginPct / 100)),
    verdictAtP50: v50.verdict,
    verdictAtP90: v90.verdict,
    verdictAtP50ReasonRu: v50.reasonRu,
    verdictAtP90ReasonRu: v90.reasonRu,
    sentenceRu,
  };
}

function uniform(rnd: () => number, min: number, max: number): number {
  return min + rnd() * (max - min);
}

/** Треугольное с правым хвостом: мода = min (перевес обычно мал, но бывает
 *  большим). CDF: F(x) = 1 − (1 − (x−min)/(max−min))²; медиана ≈ 29% вилки. */
function triangularRight(rnd: () => number, min: number, max: number): number {
  if (max <= min) return min;
  const u = rnd();
  return min + (max - min) * (1 - Math.sqrt(1 - u));
}

/** Все ли источники вариации вырождены? (для теста «нулевая вариация = точка») */
export function bandIsDegenerate(sources?: BandSources): boolean {
  return (
    (sources?.fxSigmaPct ?? 3.5) === 0 &&
    (sources?.cnySigmaPct ?? 3.5) === 0 &&
    (sources?.weightOveragePct ?? 12) === 0 &&
    (sources?.terminalVary ?? true) === false &&
    (sources?.queueVary ?? true) === false
  );
}

export const BAND_ASSUMPTIONS_LABEL = `Полоса — модель: курс ±3,5% (σ), перевес до +12%, терминал — вилка на доле партии. Правила (пошлина, НДС, сбор) не варьируются — они записаны. Ставка капитала: ${ASSUMPTIONS.annualCapitalRatePct}% годовых.`;

/**
 * Лендед-кост: полный водопад от фабрики до полки, вердикт и победитель.
 * Чистая функция: shipment + допущения → цифры. Никакого React, никакой сети.
 * Победитель — лучшая полка (вердикт → цена → окно), а не дешёвый фрахт.
 */
import {
  ASSUMPTIONS,
  CORRIDORS,
  ROUTES,
  VERDICT_RANK,
  fxFromAssumptions,
  getCatalogRow,
  getPost,
  getRoute,
} from "./data";
import { INCOTERMS } from "./incoterms";
import { computeDuty } from "./duty";
import { computeVat } from "./vat";
import { computeDelay } from "./delay";
import { monteCarloEta } from "./montecarlo";
import { convertToKzt, roundKzt } from "./money";
import type {
  DelayClass,
  FxRates,
  LandedResult,
  LineStatus,
  PostId,
  RouteId,
  RouteQuote,
  Shipment,
  Verdict,
  WaterfallLine,
} from "./types";

export interface LandedOverrides {
  /** Что-если: курс-допущение (полностью или частично). */
  fx?: Partial<FxRates>;
  /** Что-если: ставка ж/д фрахта, USD/кг. */
  railFreightUsdPerKg?: number;
  /** Что-если: брокер, ₸. */
  brokerFeeKzt?: number;
  /** Что-если: верхняя граница очереди на посту, часы. */
  queueHoursHighOverride?: number;
}

function freightUsdFor(routeId: RouteId, kg: number, overrides?: LandedOverrides): number {
  const route = getRoute(routeId);
  const f = route.freight;
  if (routeId === "cn-rail") {
    const perKg = overrides?.railFreightUsdPerKg ?? f.usdPerKg ?? 1.15;
    const chargeable = Math.max(kg, f.minChargeableKg ?? 30);
    return roundKzt(perKg * chargeable * 100) / 100;
  }
  if (routeId === "cn-truck") {
    const raw = (f.usdPerKg ?? 1.7) * kg;
    return Math.max(raw, f.minChargeUsd ?? 120);
  }
  // uz-truck
  const flat = f.flatUsdUnder1500kg ?? 180;
  if (kg <= 1500) return flat;
  return flat + (f.usdPerKgOver1500 ?? 0.08) * (kg - 1500);
}

function line(
  key: WaterfallLine["key"],
  amountKzt: number,
  formulaRu: string,
  status: LineStatus,
  extra?: Partial<WaterfallLine>,
): WaterfallLine {
  return {
    key,
    amountKzt,
    includedInGoods: false,
    status,
    formulaRu,
    ...extra,
  };
}

function verdictFor(
  suggested: number,
  ceiling: number | null,
  targetMarginPct: number,
  burn: boolean,
): { verdict: Verdict; reasonRu: string } {
  if (burn) {
    return {
      verdict: "BURN",
      reasonRu:
        "Сгорит: верхняя граница очереди больше 48 часов. Продовольствие не переживёт этот пост. Меняйте пост или дату.",
    };
  }
  if (ceiling != null && ceiling > 0) {
    if (suggested <= ceiling) {
      return {
        verdict: "SELLS",
        reasonRu: `Цена с маржой ${suggested} ₸ помещается в потолок рынка ${ceiling} ₸.`,
      };
    }
    if (suggested <= ceiling * 1.05) {
      return {
        verdict: "TIGHT",
        reasonRu: `Впритык: ${suggested} ₸ — это в пределах 5% над потолком ${ceiling} ₸. Полка живая, но дышать нечем.`,
      };
    }
    return {
      verdict: "NO_SELL",
      reasonRu: `Не продаётся: ${suggested} ₸ выше потолка рынка ${ceiling} ₸ больше чем на 5%. Сделка не сходится.`,
    };
  }
  if (targetMarginPct >= 8) {
    return { verdict: "SELLS", reasonRu: `Маржа ${targetMarginPct}% — полка живая.` };
  }
  if (targetMarginPct > 0) {
    return { verdict: "TIGHT", reasonRu: `Маржа ${targetMarginPct}% — впритык, меньше 8%.` };
  }
  return { verdict: "NO_SELL", reasonRu: "Маржа отрицательная. Считайте ещё раз." };
}

function quoteFor(
  shipment: Shipment,
  routeId: RouteId,
  fx: FxRates,
  overrides?: LandedOverrides,
): RouteQuote {
  const route = getRoute(routeId);
  const row = getCatalogRow(shipment.catalogRowId);
  const inco = INCOTERMS[shipment.incoterm];
  const asOf = ASSUMPTIONS.asOf;

  const applicable = route.origin === shipment.origin;
  if (!applicable) {
    return {
      routeId,
      applicable: false,
      inapplicableReasonRu:
        route.origin === "CN"
          ? "Маршрут из Китая — не для узбекского товара."
          : "Маршрут из Узбекистана — не для китайского товара.",
      eta: { p10Days: 0, p50Days: 0, p90Days: 0, lowDays: 0, highDays: 0 },
      waterfall: [],
      customsValueKzt: 0,
      dutyKzt: 0,
      vatKzt: 0,
      vatGhostKzt: 0,
      feeKzt: 0,
      freightKzt: 0,
      queueIdleKzt: 0,
      totalKzt: 0,
      units: 0,
      shelfCostPerUnit: 0,
      suggestedPrice: 0,
      marginOnSuggestedPct: 0,
      verdict: "NO_SELL",
      verdictReasonRu: "не применим",
      riskSentenceRu: "",
      warnings: [],
      co2Kg: 0,
      isWinner: false,
      containerLike: false,
    };
  }

  // --- пост границы и очередь
  let postId: PostId | undefined;
  let queueHoursRange: [number, number] | null = null;
  let queueHigh = 0;
  if (routeId === "uz-truck") {
    const wanted = shipment.uzPostId ?? (route.defaultPostId as PostId);
    const post = getPost(wanted) ?? getPost(route.defaultPostId ?? "konysbayeva");
    postId = post?.id as PostId;
    queueHoursRange = post?.queueHoursRange ?? null;
    queueHigh = overrides?.queueHoursHighOverride ?? queueHoursRange?.[1] ?? 0;
  }

  // --- фрахт
  const freightUsd = freightUsdFor(routeId, shipment.chargeableKg, overrides);
  const freightKzt = roundKzt(freightUsd * fx.usdKzt);
  const freightToBorderKzt = inco.freightInCustomsValue
    ? roundKzt(freightUsd * route.cvFreightShare * fx.usdKzt)
    : 0;

  // --- товар и страховка
  const goodsKzt = convertToKzt(shipment.goodsValue, shipment.currency, fx);
  const insuranceKzt = shipment.insuranceOn
    ? roundKzt((goodsKzt * ASSUMPTIONS.insuranceRatePct) / 100)
    : 0;

  // --- таможенная стоимость
  const cvKzt = goodsKzt + freightToBorderKzt + insuranceKzt;

  // --- пошлина
  const duty = computeDuty(
    row,
    shipment.origin,
    shipment.originCert,
    cvKzt,
    shipment.chargeableKg,
    fx,
    asOf,
  );

  // --- сбор и НДС (третья страна: и Китай, и Узбекистан — не члены ЕАЭС для этих целей)
  const feeKzt = 25950;
  const exciseKzt = roundKzt((cvKzt * row.excisePct) / 100);
  const vat = computeVat(row.vatRatePct, cvKzt, duty.dutyKzt, exciseKzt, feeKzt);

  // --- терминал / простой
  let terminalKzt = 0;
  let terminalRange: { min: number; max: number } | null = null;
  let queueIdleKzt = 0;
  if (route.terminal.kind === "range") {
    terminalRange = {
      min: roundKzt((route.terminal.minUsd ?? 90) * fx.usdKzt),
      max: roundKzt((route.terminal.maxUsd ?? 235) * fx.usdKzt),
    };
    terminalKzt = terminalRange.max; // для полки — верхняя граница, «если повезёт» — середина
  } else if (route.terminal.kind === "flat") {
    terminalKzt = roundKzt((route.terminal.flatUsd ?? 70) * fx.usdKzt);
  } else {
    // queue: базовая ставка + часы очереди по верхней границе
    const base = route.terminal.baseUsd ?? 40;
    const perHour = route.terminal.usdPerQueueHour ?? 8;
    queueIdleKzt = roundKzt((base + queueHigh * perHour) * fx.usdKzt);
    terminalKzt = queueIdleKzt;
  }

  const brokerKzt = overrides?.brokerFeeKzt ?? ASSUMPTIONS.brokerFeeKzt;
  const lastMileKzt = roundKzt(
    (shipment.lastMileOverrideUsd ?? route.lastMileUsd) * fx.usdKzt,
  );

  // --- стоимость опоздания
  const extraDays = route.slipDays;
  const delay = computeDelay(row.delayClass, goodsKzt, extraDays, queueHigh);
  const delayKzt = delay.reserveKzt;

  // --- водопад
  const lines: WaterfallLine[] = [];
  lines.push(
    line(
      "goods",
      goodsKzt,
      `Товар = ${shipment.goodsValue} ${shipment.currency} × курс-допущение = ${goodsKzt} ₸${inco.freightIncludedInGoods ? " (цена DAP — фрахт уже внутри)" : ""}`,
      "fixed",
    ),
  );
  lines.push(
    line(
      "freight",
      freightKzt,
      routeId === "uz-truck"
        ? `Фрахт Ташкент — Шымкент = плоская ставка ${freightUsd} USD × ${fx.usdKzt} = ${freightKzt} ₸. Ехать недолго; стоять — дорого (см. строку простоя)`
        : `Фрахт = ${freightUsd} USD × ${fx.usdKzt} = ${freightKzt} ₸ (в ТС входит доля ${Math.round(route.cvFreightShare * 100)}% — до границы ЕАЭС)`,
      "model",
    ),
  );
  if (shipment.insuranceOn) {
    lines.push(
      line(
        "insurance",
        insuranceKzt,
        `Страховка = ${ASSUMPTIONS.insuranceRatePct}% × товар = ${insuranceKzt} ₸`,
        "model",
      ),
    );
  }
  lines.push(
    line(
      "customsValue",
      cvKzt,
      `Таможенная стоимость = товар ${goodsKzt} + фрахт до границы ${freightToBorderKzt}${shipment.insuranceOn ? ` + страховка ${insuranceKzt}` : ""} = ${cvKzt} ₸. Доставка по Шымкенту после очистки в ТС НЕ входит`,
      "rule",
      { ruleId: "kz.vat.import_base" },
    ),
  );
  lines.push(
    line("duty", duty.dutyKzt, duty.formulaRu, "rule", {
      ruleId: "eaeu.apparel.from",
      includedInGoods: false,
    }),
  );
  lines.push(
    line(
      "fee",
      feeKzt,
      `Сбор за декларацию = 6 МРП × 4 325 ₸ = ${feeKzt} ₸. Третья страна (и Китай, и Узбекистан) — полная очистка. Один сбор на декларацию`,
      "rule",
      { ruleId: "kz.customs.declaration_fee" },
    ),
  );
  lines.push(
    line("vat", vat.vatKzt, `${vat.formulaRu}. ${vat.ghostFormulaRu}`, "rule", {
      ruleId: "kz.vat.standard",
    }),
  );
  if (terminalRange) {
    lines.push(
      line(
        "terminal",
        terminalKzt,
        `Терминальная лотерея на Достыке: вилка ${terminalRange.min}–${terminalRange.max} ₸ за долю сборного груза. В полку кладём верх — ${terminalRange.max} ₸; середина ${roundKzt((terminalRange.min + terminalRange.max) / 2)} ₸ — «если повезёт»`,
        "model",
        { rangeMinKzt: terminalRange.min, rangeMaxKzt: terminalRange.max },
      ),
    );
  } else if (route.terminal.kind === "flat") {
    lines.push(
      line(
        "terminal",
        terminalKzt,
        `Погрузка-выгрузка на границе = ${route.terminal.flatUsd} USD × ${fx.usdKzt} = ${terminalKzt} ₸ (плоская ставка модели, не dostyk-история)`,
        "model",
      ),
    );
  } else {
    lines.push(
      line(
        "queueIdle",
        queueIdleKzt,
        `Простой на посту = (${route.terminal.baseUsd} USD + ${queueHigh} ч × ${route.terminal.usdPerQueueHour} USD) × ${fx.usdKzt} = ${queueIdleKzt} ₸ — по ВЕРХНЕЙ границе очереди на сегодня`,
        "model",
      ),
    );
  }
  lines.push(
    line("broker", brokerKzt, `Брокер = ${brokerKzt} ₸ — плоское допущение, редактируется`, "model"),
  );
  lines.push(
    line(
      "lastMile",
      lastMileKzt,
      shipment.lastMileOverrideUsd != null
        ? `Последняя миля до Шымкента = ${shipment.lastMileOverrideUsd} USD × ${fx.usdKzt} = ${lastMileKzt} ₸ (доставка из места DAP — не в цене поставщика)`
        : `Последняя миля до Шымкента = ${route.lastMileUsd} USD × ${fx.usdKzt} = ${lastMileKzt} ₸`,
      "model",
    ),
  );
  if (delayKzt > 0 || delay.burn) {
    lines.push(
      line(
        row.delayClass === "produce" ? "spoilage" : "delayRisk",
        delayKzt,
        delay.formulaRu,
        "model",
      ),
    );
  }

  // Пометки DAP: что уже в цене поставщика — серым, в сумму не входит.
  const marked = lines.map((l) => {
    if ((l.key === "freight" || l.key === "insurance") && inco.freightIncludedInGoods) {
      return { ...l, includedInGoods: true, formulaRu: l.formulaRu + " — уже в цене поставщика (DAP)" };
    }
    if ((l.key === "terminal" || l.key === "queueIdle") && inco.terminalIncludedInGoods) {
      return {
        ...l,
        includedInGoods: true,
        formulaRu: l.formulaRu + " — в цене DAP; если счёт прилетит позже — это вскрытие",
      };
    }
    return l;
  });

  // --- итог: сумма строк, не включённых в цену товара; ТС — субтотал, не суммируем
  const totalKzt = marked
    .filter((l) => !l.includedInGoods && l.key !== "customsValue")
    .reduce((s, l) => s + l.amountKzt, 0);

  const units = row.unitKind === "kg" ? shipment.chargeableKg : shipment.pieces;
  const shelf = units > 0 ? roundKzt(totalKzt / units) : 0;
  const suggested = roundKzt(shelf * (1 + shipment.targetMarginPct / 100));
  const marginOnSuggested = suggested > 0 ? ((suggested - shelf) / suggested) * 100 : 0;

  const { verdict, reasonRu } = verdictFor(
    suggested,
    shipment.bazaarCeiling,
    shipment.targetMarginPct,
    delay.burn,
  );

  // --- окно прибытия и P10/P50/P90
  let eta;
  if (routeId === "uz-truck") {
    const qLow = queueHoursRange?.[0] ?? 0;
    const qHighEff = overrides?.queueHoursHighOverride ?? queueHoursRange?.[1] ?? 0;
    eta = monteCarloEta({
      baseLowDays: (route.roadHours ?? 6) / 24,
      baseHighDays: (route.roadHours ?? 6) / 24,
      slipDays: route.slipDays,
      queueHoursRange: [qLow, qHighEff],
      seedKey: `${routeId}:${postId}:${shipment.storyId ?? "x"}`,
    });
  } else {
    eta = monteCarloEta({
      baseLowDays: route.transitDays[0],
      baseHighDays: route.transitDays[1],
      slipDays: route.slipDays,
      queueHoursRange: null,
      seedKey: `${routeId}:${shipment.storyId ?? "x"}`,
    });
  }

  const co2Kg =
    Math.round(
      ((shipment.chargeableKg / 1000) * route.distanceKm * route.co2GramsPerTonKm) / 100,
    ) / 10;

  const containerLike =
    routeId === "cn-rail" &&
    shipment.chargeableKg >= (route.freight.containerLikeKgThreshold ?? 8000);

  const riskSentenceRu = buildRiskSentence(routeId, row.delayClass, delay, terminalRange, queueHigh, containerLike, route.freight.containerLikeNote ?? "");

  return {
    routeId,
    applicable: true,
    postId,
    eta,
    waterfall: marked,
    customsValueKzt: cvKzt,
    dutyKzt: duty.dutyKzt,
    vatKzt: vat.vatKzt,
    vatGhostKzt: vat.ghostDeltaKzt,
    feeKzt,
    freightKzt,
    queueIdleKzt,
    totalKzt,
    units,
    shelfCostPerUnit: shelf,
    suggestedPrice: suggested,
    marginOnSuggestedPct: Math.round(marginOnSuggested * 10) / 10,
    verdict,
    verdictReasonRu: reasonRu,
    riskSentenceRu,
    warnings: duty.warnings,
    co2Kg,
    isWinner: false,
    containerLike,
  };
}

function buildRiskSentence(
  routeId: RouteId,
  delayClass: DelayClass,
  delay: { burn: boolean; reorderRisk: boolean },
  terminalRange: { min: number; max: number } | null,
  queueHigh: number,
  containerLike: boolean,
  containerNote: string,
): string {
  const parts: string[] = [];
  if (delay.burn) {
    parts.push("Груз сгорит на этом посту — очередь длиннее 48 часов.");
  }
  if (terminalRange) {
    parts.push("Терминал на Достыке сегодня не цена, а вилка.");
  }
  if (routeId === "uz-truck") {
    parts.push(`Очередь до ${queueHigh} часов — это и есть срок, и это же деньги простоя.`);
  }
  if (delay.reorderRisk) {
    parts.push("Срыв больше 5 дней — оптовый клиент уйдёт к соседнему контейнеру.");
  }
  if (delayClass === "electronics") {
    parts.push("Электронику досматривают — календарь может сдвинуться независимо от очереди.");
  }
  if (containerLike) {
    parts.push(containerNote);
  }
  if (parts.length === 0) {
    parts.push("Спокойный маршрут: без известных нам аномалий на эту дату.");
  }
  return parts.join(" ");
}

/** Главная функция движка: партия → полки по трём коридорам. */
export function computeLanded(
  shipment: Shipment,
  overrides?: LandedOverrides,
): LandedResult {
  const fx: FxRates = { ...fxFromAssumptions(), ...(overrides?.fx ?? {}) };
  const row = getCatalogRow(shipment.catalogRowId);
  const routeOrder: RouteId[] = ["uz-truck", "cn-truck", "cn-rail"];

  const quotes = ROUTES.map((r) => quoteFor(shipment, r.id, fx, overrides)).filter(
    (q) => q.applicable,
  );

  // Победитель: вердикт → полка → tighter окно. Дешёвый фрахт не выигрывает.
  let winner: RouteQuote | null = null;
  for (const q of quotes) {
    if (!winner) {
      winner = q;
      continue;
    }
    const rankDiff = VERDICT_RANK[q.verdict] - VERDICT_RANK[winner.verdict];
    if (
      rankDiff > 0 ||
      (rankDiff === 0 && q.shelfCostPerUnit < winner.shelfCostPerUnit) ||
      (rankDiff === 0 &&
        q.shelfCostPerUnit === winner.shelfCostPerUnit &&
        q.eta.p90Days - q.eta.p10Days < winner.eta.p90Days - winner.eta.p10Days)
    ) {
      winner = q;
    }
  }
  if (winner) winner.isWinner = true;

  // Порядок для UI: победитель первым, затем по полке.
  quotes.sort((a, b) => {
    if (a.isWinner) return -1;
    if (b.isWinner) return 1;
    return a.shelfCostPerUnit - b.shelfCostPerUnit;
  });

  return {
    shipment,
    catalogRow: row,
    quotes,
    winnerRouteId: winner?.routeId ?? null,
    computedAtIso: ASSUMPTIONS.asOf,
    asOf: ASSUMPTIONS.asOf,
  };
}

/** Альтернативные посты для карточки UZ: сколько стоит «другой пост». */
export function uzPostAlternatives(
  shipment: Shipment,
  overrides?: LandedOverrides,
): Array<{ postId: PostId; shelfCostPerUnit: number; verdict: Verdict; queueHigh: number; totalKzt: number }> {
  const route = getRoute("uz-truck");
  const ids = route.borderPostIds ?? ["konysbayeva", "kaplanbek"];
  const fx: FxRates = { ...fxFromAssumptions(), ...(overrides?.fx ?? {}) };
  return ids
    .filter((id) => id !== (shipment.uzPostId ?? route.defaultPostId))
    .map((id) => {
      const q = quoteFor({ ...shipment, uzPostId: id as PostId }, "uz-truck", fx, overrides);
      const post = getPost(id);
      return {
        postId: id as PostId,
        shelfCostPerUnit: q.shelfCostPerUnit,
        verdict: q.verdict,
        queueHigh: post?.queueHoursRange?.[1] ?? 0,
        totalKzt: q.totalKzt,
      };
    });
}

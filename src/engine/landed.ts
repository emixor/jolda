/**
 * Лендед-кост: полный водопад от фабрики до полки, вердикт и победитель.
 * Чистая функция: shipment + допущения → цифры. Никакого React, никакой сети.
 * Победитель — лучшая полка (вердикт → цена → окно), а не дешёвый фрахт.
 *
 * Два разных килограмма (объявлены явно, чтобы их не путали):
 *  - фактический вес (chargeableKg) — база специфической пошлины €/кг;
 *  - объёмный вес фрахта max(факт, м³ × 200) — база тарифа перевозчика.
 * Фрахт по объёму, пошлина по факту — так устроен счёт экспедитора.
 */
import {
  ASSUMPTIONS,
  ROUTES,
  VERDICT_RANK,
  declarationFeeKzt,
  fxFromAssumptions,
  getCatalogRow,
  getPost,
  getRoute,
} from "./data";
import { INCOTERMS } from "./incoterms";
import { computeDuty } from "./duty";
import { computeVat, resolveVatRatePct } from "./vat";
import { computeDelay } from "./delay";
import { monteCarloEta } from "./montecarlo";
import { convertToKzt, roundKzt } from "./money";
import type {
  CatalogRow,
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
  /** Что-если / пул / котировка экспедитора: фрахт партии, USD (замена тарифа модели). */
  freightOverrideUsd?: number;
  /** Что-если: ставка ж/д фрахта, USD/кг. */
  railFreightUsdPerKg?: number;
  /** Что-если: брокер, ₸. */
  brokerFeeKzt?: number;
  /** Что-если: верхняя граница очереди на посту, часы. */
  queueHoursHighOverride?: number;
  /** Что-если: терминал Достыка, USD на партию (обработка + доля контейнера). */
  railTerminalUsd?: number;
  /** Машина времени: расчётная дата правил (окна НДС/сбора/пошлины). */
  asOf?: string;
}

/** Объёмный вес фрахта: max(факт, м³ × 200) — модель сборных перевозок. */
export function chargeableFreightKgFor(shipment: Shipment): number {
  const vol = shipment.volumeM3 ?? null;
  if (vol == null || vol <= 0) return shipment.chargeableKg;
  return Math.max(shipment.chargeableKg, vol * (ASSUMPTIONS.volumetricKgPerM3 ?? 200));
}

/** Фрахт в USD по тарифу маршрута — от объёмного веса, не от «таможенного».
 *  freightOverrideUsd — котировка извне (пул или экспедитор): тариф модели молчит. */
export function freightUsdFor(
  routeId: RouteId,
  shipment: Shipment,
  overrides?: LandedOverrides,
): number {
  if (overrides?.freightOverrideUsd != null) {
    return Math.round(overrides.freightOverrideUsd * 100) / 100;
  }
  const route = getRoute(routeId);
  const f = route.freight;
  const kg = chargeableFreightKgFor(shipment);
  if (routeId === "cn-rail") {
    const perKg = overrides?.railFreightUsdPerKg ?? f.usdPerKg ?? 1.15;
    const chargeable = Math.max(kg, f.minChargeableKg ?? 30);
    return roundKzt(perKg * chargeable * 100) / 100;
  }
  if (routeId === "cn-truck") {
    const raw = (f.usdPerKg ?? 1.7) * kg;
    return Math.max(raw, f.minChargeUsd ?? 120);
  }
  // uz-truck: плоская ставка до 1500 кг + перевес
  const flat = f.flatUsdUnder1500kg ?? 180;
  if (kg <= 1500) return flat;
  return flat + (f.usdPerKgOver1500 ?? 0.08) * (kg - 1500);
}

/** Таможенная стоимость по правилу маршрута и инкотерму — единая для движка и развилки. */
export function estimateCustomsValue(
  shipment: Shipment,
  routeId: RouteId,
  fx: FxRates,
  overrides?: LandedOverrides,
): { cvKzt: number; goodsKzt: number; freightToBorderKzt: number; insuranceKzt: number; freightUsd: number } {
  const route = getRoute(routeId);
  const inco = INCOTERMS[shipment.incoterm];
  const goodsKzt = convertToKzt(shipment.goodsValue, shipment.currency, fx);
  const insuranceKzt = shipment.insuranceOn
    ? roundKzt((goodsKzt * ASSUMPTIONS.insuranceRatePct) / 100)
    : 0;
  const freightUsd = freightUsdFor(routeId, shipment, overrides);
  const freightToBorderKzt = inco.freightInCustomsValue
    ? roundKzt(freightUsd * route.cvFreightShare * fx.usdKzt)
    : 0;
  return {
    cvKzt: goodsKzt + freightToBorderKzt + insuranceKzt,
    goodsKzt,
    freightToBorderKzt,
    insuranceKzt,
    freightUsd,
  };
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

/** Вердикт против потолка базара — чистая функция (полоса цены переиспользует). */
export function verdictFor(
  suggested: number,
  ceiling: number | null,
  targetMarginPct: number,
  burn: boolean,
  units: number,
): { verdict: Verdict; reasonRu: string } {
  if (units <= 0) {
    return {
      verdict: "NO_SELL",
      reasonRu:
        "Количество единиц — ноль: полку считать не из чего. Заполните «штук» или «вес».",
    };
  }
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

/** Идентификатор правила для строки «Пошлина» — по типу ставки, а не «apparel всегда». */
function dutyRuleIdFor(row: CatalogRow): string | undefined {
  if (row.duty.kind === "zero-with-origin") return "cis.fta.uz";
  if (row.validFrom && row.validTo) return "eaeu.apparel.from"; // окно действия apparel-ставок
  return undefined;
}

/** Внутренние опции расчёта маршрута: полоса цены и кроссовер гоняют
 *  сотни прогонов и не хотят платить за Монте-Карло ETA в каждом. */
export interface QuoteComputeOptions {
  /** Пропустить Монте-Карло ETA (окно нулевое) — для массовых прогонов. */
  skipEta?: boolean;
}

export function quoteFor(
  shipment: Shipment,
  routeId: RouteId,
  fx: FxRates,
  overrides?: LandedOverrides,
  opts?: QuoteComputeOptions,
): RouteQuote {
  const route = getRoute(routeId);
  const row = getCatalogRow(shipment.catalogRowId);
  const inco = INCOTERMS[shipment.incoterm];
  const asOf = overrides?.asOf ?? ASSUMPTIONS.asOf;

  const applicable = route.origin === shipment.origin;
  if (!applicable) {
    return {
      routeId,
      applicable: false,
      asOfIso: asOf,
      vatRatePctEffective: row.vatRatePct,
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
      queueHoursHigh: 0,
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
      terminalFairKzt: null,
      terminalRangeUsd: null,
      terminalSharePct: null,
      capitalCostPerUnitKzt: 0,
      cashAdjustedShelfPerUnit: 0,
      terminalKzt: 0,
      lastMileKzt: 0,
      brokerKzt: 0,
      freightToBorderKzt: 0,
      insuranceKzt: 0,
    };
  }

  // --- пост границы и очередь
  let postId: PostId | undefined;
  let queueHoursRange: [number, number] | null = null;
  let queueHigh = 0;
  const extraWarnings: RouteQuote["warnings"] = [];
  if (routeId === "uz-truck") {
    const wanted = shipment.uzPostId ?? (route.defaultPostId as PostId);
    let post = getPost(wanted) ?? getPost(route.defaultPostId ?? "konysbayeva");
    // Закрытый пост не обслуживает фуры: честно падаем на дефолт с предупреждением,
    // а не считаем несуществующую очередь.
    if (post && (post.strain === "closed" || post.freight === false)) {
      extraWarnings.push({
        code: "POST_UNAVAILABLE",
        textRu: `Пост «${post.name}» закрыт для грузовых — расчёт по умолчанию: ${getPost(route.defaultPostId ?? "konysbayeva")?.name ?? "Конысбаева"}.`,
      });
      post = getPost(route.defaultPostId ?? "konysbayeva");
    }
    postId = post?.id as PostId;
    queueHoursRange = post?.queueHoursRange ?? null;
    queueHigh = overrides?.queueHoursHighOverride ?? queueHoursRange?.[1] ?? 0;
  }

  // --- фрахт (по объёмному весу) и таможенная стоимость
  const freightKg = chargeableFreightKgFor(shipment);
  const freightUsd = freightUsdFor(routeId, shipment, overrides);
  const freightKzt = roundKzt(freightUsd * fx.usdKzt);
  const cvParts = estimateCustomsValue(shipment, routeId, fx, overrides);
  const { cvKzt, goodsKzt, freightToBorderKzt, insuranceKzt } = cvParts;

  // --- пошлина (по фактическому весу — килограмм таможни не объёмный)
  const duty = computeDuty(
    row,
    shipment.origin,
    shipment.originCertState,
    cvKzt,
    shipment.chargeableKg,
    fx,
    asOf,
  );

  // --- сбор и НДС (третья страна: и Китай, и Узбекистан — не члены ЕАЭС для этих целей).
  // Сбор и ставка НДС — записи с окном действия: asOf (машина времени) решает окно.
  const feeKzt = declarationFeeKzt(asOf);
  const exciseKzt = roundKzt((cvKzt * row.excisePct) / 100);
  const vatRate = resolveVatRatePct(row, asOf);
  const vatGhostNote =
    vatRate.pct >= vatRate.ghostPct
      ? `В таблице 2025 года НДС был ${vatRate.ghostPct}%. Прошлогодняя таблица — не бесплатна.`
      : `С 1 января 2026 НДС ${vatRate.ghostPct}% — дороже. Считать партию 2026 года по таблице 2025-го — дорогая привычка.`;
  const vat = computeVat(vatRate.pct, cvKzt, duty.dutyKzt, exciseKzt, feeKzt, {
    ghostRatePct: vatRate.ghostPct,
    ghostNoteRu: vatGhostNote,
  });

  // --- терминал / простой
  let terminalKzt = 0;
  let terminalRange: { min: number; max: number } | null = null;
  let terminalRangeUsd: [number, number] | null = null;
  let terminalFairKzt: number | null = null;
  let terminalSharePct: number | null = null;
  let terminalFairUsd = 0;
  let queueIdleKzt = 0;
  if (route.terminal.kind === "range") {
    // Терминал = обработка консигнации (плоско) + м³-ДОЛЯ контейнерной вилки.
    // Вилка $90–235 — за КОНТЕЙНЕР (≈ 68 м³); на партию ложится доля м³/68.
    // Это исправляет главную боль старой модели: весь контейнер больше не
    // ложится на сборную партию 0,9 м³. Честно и в другую сторону:
    // объём неизвестен — считаем консервативно всю ставку и предупреждаем.
    const perConsignmentUsd = route.terminal.perConsignmentUsd ?? 0;
    const containerCbm = route.terminal.containerCbm ?? 68;
    const vol = shipment.volumeM3;
    if (vol == null || vol <= 0) {
      extraWarnings.push({
        code: "VOLUME_UNKNOWN",
        textRu:
          "Объём партии неизвестен — контейнерная вилка терминала положена на партию целиком (верх). Спросите объём у поставщика: доля контейнера считается от кубов.",
      });
      terminalSharePct = null;
    } else {
      terminalSharePct = Math.min(1, vol / containerCbm);
    }
    const share = terminalSharePct ?? 1;
    const minUsd = perConsignmentUsd + share * (route.terminal.minUsd ?? 90);
    const maxUsd = perConsignmentUsd + share * (route.terminal.maxUsd ?? 235);
    terminalFairUsd = perConsignmentUsd + share * (route.terminal.contractUsd ?? route.terminal.minUsd ?? 90);
    terminalRange = {
      min: roundKzt(minUsd * fx.usdKzt),
      max: roundKzt(maxUsd * fx.usdKzt),
    };
    terminalRangeUsd = [
      Math.round(minUsd * 100) / 100,
      Math.round(maxUsd * 100) / 100,
    ];
    terminalFairKzt = roundKzt(terminalFairUsd * fx.usdKzt);
    // В полку — верх вилки на ДОЛЕ партии; «если повезёт» — договорная доля.
    terminalKzt =
      overrides?.railTerminalUsd != null
        ? roundKzt(overrides.railTerminalUsd * fx.usdKzt)
        : terminalRange.max;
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
  const volumetricNote =
    shipment.volumeM3 != null && shipment.volumeM3 > 0
      ? ` Объёмный вес: max(${shipment.chargeableKg} кг; ${shipment.volumeM3} м³ × ${ASSUMPTIONS.volumetricKgPerM3}) = ${Math.round(freightKg * 100) / 100} кг — фрахт по объёму, пошлина по факту`
      : "";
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
        : `Фрахт до Шымкента = ${freightUsd} USD × ${fx.usdKzt} = ${freightKzt} ₸ (в ТС входит доля ${Math.round(route.cvFreightShare * 100)}% — до границы ЕАЭС).${volumetricNote}`,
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
      `Таможенная стоимость = товар ${goodsKzt} + фрахт до границы ${freightToBorderKzt}${shipment.insuranceOn ? ` + страховка ${insuranceKzt}` : ""} = ${cvKzt} ₸. Доставка по Шымкенту после очистки в ТС НЕ входит${inco.freightInCustomsValue ? "" : ". DAP: транспорт уже в цене поставщика — в ТС отдельно не добавляем"}`,
      "rule",
      { ruleId: "eaeu.customs.value" },
    ),
  );
  lines.push(
    line("duty", duty.dutyKzt, duty.formulaRu, "rule", {
      ruleId: dutyRuleIdFor(row),
      includedInGoods: false,
    }),
  );
  // Акциз в базе НДС сидит, но в каталоге он нулевой: строка появляется
  // только если ставка реально есть — не молчим и не показываем пустышку.
  if (exciseKzt > 0) {
    lines.push(
      line(
        "excise",
        exciseKzt,
        `Акциз = ${row.excisePct}% × ТС = ${exciseKzt} ₸ — входит в базу НДС (ст. 466(1))`,
        "rule",
      ),
    );
  }
  lines.push(
    line(
      "fee",
      feeKzt,
      asOf < "2026-01-01"
        ? `Сбор за декларацию (окно 2025, машина времени) = 6 МРП × 3 932 ₸ = ${feeKzt} ₸. Один сбор на декларацию`
        : `Сбор за декларацию = 6 МРП × 4 325 ₸ = ${feeKzt} ₸. Третья страна (и Китай, и Узбекистан) — полная очистка. Один сбор на декларацию`,
      "rule",
      { ruleId: asOf < "2026-01-01" ? "kz.customs.declaration_fee.2025" : "kz.customs.declaration_fee" },
    ),
  );
  lines.push(
    line("vat", vat.vatKzt, `${vat.formulaRu}. ${vat.ghostFormulaRu}`, "rule", {
      ruleId: vatRate.ruleId === "catalog" ? "kz.vat.standard" : vatRate.ruleId,
    }),
  );
  if (terminalRange) {
    const fair = terminalFairKzt ?? terminalRange.min;
    const sharePctText =
      terminalSharePct != null
        ? `${Math.round(terminalSharePct * 1000) / 10}% контейнера`
        : "вся ставка контейнера (объём неизвестен — спросите кубы!)";
    const overrideNote =
      overrides?.railTerminalUsd != null
        ? `Ваше допущение «что если»: ${overrides.railTerminalUsd} USD на партию`
        : `Справедливая доля — договорная: $${terminalFairUsd.toFixed(2)} = ${fair} ₸. Спрашивайте с экспедитора`;
    lines.push(
      line(
        "terminal",
        terminalKzt,
        `Терминал Достыка = $${route.terminal.perConsignmentUsd ?? 0} обработка консигнации + ${sharePctText} × вилка $${route.terminal.minUsd ?? 90}–${route.terminal.maxUsd ?? 235} = ${terminalRange.min}–${terminalRange.max} ₸. В полку — верх на доле партии: ${terminalKzt} ₸. ${overrideNote}`,
        "model",
        { rangeMinKzt: terminalRange.min, rangeMaxKzt: terminalRange.max, fairKzt: fair },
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
    units,
  );

  // --- окно прибытия и P10/P50/P90 (одно и то же окно — от него же обещание).
  // Массовые прогоны (полоса цены, кроссовер) пропускают Монте-Карло ETA.
  let eta;
  if (opts?.skipEta) {
    eta = { p10Days: 0, p50Days: 0, p90Days: 0, lowDays: 0, highDays: 0 };
  } else if (routeId === "uz-truck") {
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
      ((freightKg / 1000) * route.distanceKm * route.co2GramsPerTonKm) / 100,
    ) / 10;

  const containerLike =
    routeId === "cn-rail" &&
    freightKg >= (route.freight.containerLikeKgThreshold ?? 8000);

  const riskSentenceRu = buildRiskSentence(routeId, row.delayClass, delay, terminalRange, queueHigh, containerLike, route.freight.containerLikeNote ?? "");

  // --- стоимость денег в пути: медленный маршрут занимал её капитал дольше.
  // Рейтинг «полка + деньги» честен, когда вердикты равны: дешёвая, но медленная
  // ж/д партия честно проигрывает быстрому авто на дорогом товаре.
  const capitalDays = eta.p50Days > 0 ? eta.p50Days : (route.transitDays[0] + route.transitDays[1]) / 2;
  const capitalCostPerUnitKzt =
    units > 0 && !opts?.skipEta
      ? roundKzt((totalKzt * (ASSUMPTIONS.annualCapitalRatePct / 100) * capitalDays) / 365 / units)
      : 0;
  const cashAdjustedShelfPerUnit = opts?.skipEta
    ? shelf
    : shelf + capitalCostPerUnitKzt;

  return {
    routeId,
    applicable: true,
    postId,
    asOfIso: asOf,
    vatRatePctEffective: vatRate.pct,
    eta,
    waterfall: marked,
    customsValueKzt: cvKzt,
    dutyKzt: duty.dutyKzt,
    vatKzt: vat.vatKzt,
    vatGhostKzt: vat.ghostDeltaKzt,
    feeKzt,
    freightKzt,
    queueIdleKzt,
    queueHoursHigh: queueHigh,
    totalKzt,
    units,
    shelfCostPerUnit: shelf,
    capitalCostPerUnitKzt,
    cashAdjustedShelfPerUnit,
    suggestedPrice: suggested,
    marginOnSuggestedPct: Math.round(marginOnSuggested * 10) / 10,
    verdict,
    verdictReasonRu: reasonRu,
    riskSentenceRu,
    warnings: [...duty.warnings, ...extraWarnings],
    co2Kg,
    isWinner: false,
    containerLike,
    terminalFairKzt,
    terminalRangeUsd,
    terminalSharePct,
    terminalKzt,
    lastMileKzt,
    brokerKzt,
    freightToBorderKzt,
    insuranceKzt,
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

  const quotes = ROUTES.map((r) => quoteFor(shipment, r.id, fx, overrides)).filter(
    (q) => q.applicable,
  );

  // Победитель: вердикт → ПОЛКА + ДЕНЬГИ В ПУТИ → tighter окно.
  // Дешёвый фрахт не выигрывает, и «дёшево, но медленно» тоже: капитал
  // считается по P50 прибытия (ставка — допущение annualCapitalRatePct).
  let winner: RouteQuote | null = null;
  for (const q of quotes) {
    if (!winner) {
      winner = q;
      continue;
    }
    const rankDiff = VERDICT_RANK[q.verdict] - VERDICT_RANK[winner.verdict];
    if (
      rankDiff > 0 ||
      (rankDiff === 0 && q.cashAdjustedShelfPerUnit < winner.cashAdjustedShelfPerUnit) ||
      (rankDiff === 0 &&
        q.cashAdjustedShelfPerUnit === winner.cashAdjustedShelfPerUnit &&
        q.eta.p90Days - q.eta.p10Days < winner.eta.p90Days - winner.eta.p10Days)
    ) {
      winner = q;
    }
  }
  if (winner) winner.isWinner = true;

  // Порядок для UI: победитель первым, затем по полке с деньгами.
  quotes.sort((a, b) => {
    if (a.isWinner) return -1;
    if (b.isWinner) return 1;
    return a.cashAdjustedShelfPerUnit - b.cashAdjustedShelfPerUnit;
  });

  const asOfEffective = overrides?.asOf ?? ASSUMPTIONS.asOf;
  return {
    shipment,
    catalogRow: row,
    quotes,
    winnerRouteId: winner?.routeId ?? null,
    computedAtIso: ASSUMPTIONS.asOf,
    asOf: asOfEffective,
    fxUsed: fx,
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

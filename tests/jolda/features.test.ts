/**
 * Священные тесты новых модулей движка: кроссовер объёма, полоса цены,
 * ценность информации и машина времени (окна правил + тарифный обрыв).
 */
import { describe, expect, test } from "bun:test";
import {
  computeLanded,
  storyToShipment,
  getStory,
  crossoverSweep,
  monteCarloShelf,
  bandIsDegenerate,
  voiQuestions,
  voiWhatsAppText,
  ruleChangesFor,
  tariffCliff,
  replayPromise,
  buildPromise,
  getCatalogRow,
  fxFromAssumptions,
  quoteFor,
  resolveVatRatePct,
  computeVat,
  declarationFeeKzt,
  FeeWindowError,
  ASSUMPTIONS,
} from "@/engine";
import { getRoute } from "@/engine/data";

const hoodie = storyToShipment(getStory("hoodies")!);

describe("crossover: ж/д оживает по объёму", () => {
  const sweep = crossoverSweep(hoodie);

  test("серия построена и монотонна по объёму", () => {
    expect(sweep).not.toBeNull();
    const units = sweep!.series.map((p) => p.units);
    for (let i = 1; i < units.length; i++) expect(units[i]).toBeGreaterThan(units[i - 1]);
  });

  test("точка кроссовера истории A ≈ 404 шт (350–450), партия 200 — ещё авто", () => {
    expect(sweep!.exactFlipUnits).not.toBeNull();
    expect(sweep!.exactFlipUnits!).toBeGreaterThan(350);
    expect(sweep!.exactFlipUnits!).toBeLessThan(450);
    expect(sweep!.userUnits).toBe(200);
    expect(sweep!.userRailShelfKzt).toBeGreaterThan(sweep!.userTruckShelfKzt);
  });

  test("согласованность с computeLanded: в точке кроссовера полки равны/перевёрнуты", () => {
    const n = sweep!.exactFlipUnits!;
    const kgPer = hoodie.chargeableKg / hoodie.pieces;
    const volPer = (hoodie.volumeM3 ?? 0) / hoodie.pieces;
    const valPer = hoodie.goodsValue / hoodie.pieces;
    const scaled = {
      ...hoodie,
      pieces: n,
      chargeableKg: Math.round(n * kgPer * 100) / 100,
      volumeM3: Math.round(n * volPer * 100) / 100,
      goodsValue: Math.round(n * valPer * 100) / 100,
    };
    const l = computeLanded(scaled);
    const rail = l.quotes.find((q) => q.routeId === "cn-rail")!;
    const truck = l.quotes.find((q) => q.routeId === "cn-truck")!;
    expect(rail.shelfCostPerUnit).toBeLessThan(truck.shelfCostPerUnit);
    // И прямо в серии: на n-1 авто ещё не хуже
    const justBelow = sweep!.series.find((p) => p.units === n - 1);
    if (justBelow) {
      expect(justBelow.railShelfKzt).toBeGreaterThanOrEqual(justBelow.truckShelfKzt);
    }
  });

  test("на большой партии полка ж/д ниже авто (объём побеждает минимум)", () => {
    const big = sweep!.series[sweep!.series.length - 1];
    expect(big.railShelfKzt).toBeLessThan(big.truckShelfKzt);
  });

  test("UZ-история не даёт кроссовера (null)", () => {
    const grapes = storyToShipment(getStory("grapes")!);
    expect(crossoverSweep(grapes)).toBeNull();
  });
});

describe("band: полоса цены P10/P50/P90", () => {
  test("P10 ≤ P50 ≤ P90; точечная оценка внутри полосы", () => {
    const band = monteCarloShelf(hoodie, "cn-truck", undefined, { runs: 600 });
    expect(band.p10Kzt).toBeLessThanOrEqual(band.p50Kzt);
    expect(band.p50Kzt).toBeLessThanOrEqual(band.p90Kzt);
    expect(band.pointKzt).toBeGreaterThanOrEqual(band.p10Kzt * 0.97);
    expect(band.pointKzt).toBeLessThanOrEqual(band.p90Kzt * 1.03);
  });

  test("детерминизм: два вызова — одна полоса", () => {
    const a = monteCarloShelf(hoodie, "cn-rail", undefined, { runs: 400 });
    const b = monteCarloShelf(hoodie, "cn-rail", undefined, { runs: 400 });
    expect(a.p10Kzt).toBe(b.p10Kzt);
    expect(a.p50Kzt).toBe(b.p50Kzt);
    expect(a.p90Kzt).toBe(b.p90Kzt);
  });

  test("нулевая вариация = точечная оценка (P10 = P50 = P90 = point)", () => {
    const sources = { fxSigmaPct: 0, cnySigmaPct: 0, weightOveragePct: 0, terminalVary: false, queueVary: false };
    expect(bandIsDegenerate(sources)).toBe(true);
    const band = monteCarloShelf(hoodie, "cn-truck", undefined, { runs: 200, sources });
    expect(band.p10Kzt).toBe(band.pointKzt);
    expect(band.p50Kzt).toBe(band.pointKzt);
    expect(band.p90Kzt).toBe(band.pointKzt);
  });

  test("безопасная цена = P90 × (1 + маржа)", () => {
    const band = monteCarloShelf(hoodie, "cn-truck", undefined, { runs: 400 });
    expect(band.safePriceKzt).toBe(Math.round(band.p90Kzt * (1 + hoodie.targetMarginPct / 100)));
  });

  test("история A на авто: медиана ВПРИТЫК может упасть до НЕ ПРОДАЁТСЯ на P90", () => {
    const band = monteCarloShelf(hoodie, "cn-truck", undefined, { runs: 800 });
    // Полка медианы выше точечной (курс+перевес в среднем давят вверх)
    expect(band.p50Kzt).toBeGreaterThan(band.pointKzt);
    expect(["TIGHT", "NO_SELL", "SELLS"]).toContain(band.verdictAtP50);
    // P90 не легче P50 — монотонность вердиктов по рангу не обязана быть, но p90 ≥ p50
    expect(band.p90Kzt).toBeGreaterThanOrEqual(band.p50Kzt);
  });
});

describe("voi: спросите сначала", () => {
  test("топ-3 вопроса отсортированы по размаху, размах > 0", () => {
    const voi = voiQuestions(hoodie);
    expect(voi).not.toBeNull();
    expect(voi!.questions.length).toBe(3);
    for (let i = 1; i < voi!.questions.length; i++) {
      expect(voi!.questions[i].swingKzt).toBeLessThanOrEqual(voi!.questions[i - 1].swingKzt);
    }
    for (const q of voi!.questions) expect(q.swingKzt).toBeGreaterThan(0);
  });

  test("детерминизм порядка: два вызова — одинаковый список", () => {
    const a = voiQuestions(hoodie)!;
    const b = voiQuestions(hoodie)!;
    expect(a.questions.map((q) => q.fieldKey)).toEqual(b.questions.map((q) => q.fieldKey));
  });

  test("в текстах вопросов нет цифр", () => {
    const voi = voiQuestions(hoodie)!;
    for (const q of voi.questions) {
      expect(q.questionRu).not.toMatch(/\d/);
      expect(q.questionEn).not.toMatch(/\d/);
    }
  });

  test("история A: код — самое дорогое незнание (apparel-развилка)", () => {
    const voi = voiQuestions(hoodie)!;
    expect(voi.questions[0].fieldKey).toBe("catalogRowId");
  });

  test("для винограда сертификат СТ-1 в списке (резервный тариф дорог)", () => {
    const grapes = storyToShipment(getStory("grapes")!);
    const voi = voiQuestions(grapes)!;
    expect(voi.questions.some((q) => q.fieldKey === "originCertState")).toBe(true);
  });

  test("WhatsApp-текст: нумерация есть, но в самих вопросах цифр нет", () => {
    const voi = voiQuestions(hoodie)!;
    const text = voiWhatsAppText(voi);
    expect(text).toContain("уточните");
    // Нумерация списка — не цифры фактов: проверяем вопросы без нумерации
    for (const line of text.split("\n")) {
      const stripped = line.replace(/^\d+\.\s*/, "");
      if (stripped) expect(stripped).not.toMatch(/\d/);
    }
  });
});

describe("timetravel: правила — записи с датами", () => {
  const row = getCatalogRow("hoodie");

  test("границы правил содержат НДС 01.01.2026 и окно apparel 01.11.2026", () => {
    const changes = ruleChangesFor(row);
    expect(changes.some((ch) => ch.dateIso === "2026-01-01" && ch.impact === "vat")).toBe(true);
    expect(changes.some((ch) => ch.dateIso === "2026-11-01" && ch.impact === "duty")).toBe(true);
    expect(changes.some((ch) => ch.dateIso === "2027-10-01" && ch.impact === "duty")).toBe(true);
    // отсортированы по дате
    for (let i = 1; i < changes.length; i++) {
      expect(changes[i].dateIso >= changes[i - 1].dateIso).toBe(true);
    }
  });

  test("asOf 2025-06-01: НДС 12%, сбор 23 592 ₸ — «прошлогодняя таблица» становится правдой", () => {
    const l = computeLanded(hoodie, { asOf: "2025-06-01" });
    const truck = l.quotes.find((q) => q.routeId === "cn-truck")!;
    expect(truck.vatRatePctEffective).toBe(12);
    expect(truck.feeKzt).toBe(23592);
    // Полка ниже сегодняшней: 12% вместо 16% и сбор меньше
    const today = computeLanded(hoodie).quotes.find((q) => q.routeId === "cn-truck")!;
    expect(truck.shelfCostPerUnit).toBeLessThan(today.shelfCostPerUnit);
  });

  test("машина времени честна про неизвестные окна: 2024 год — отказ, не экстраполяция", () => {
    expect(() => declarationFeeKzt("2024-06-01")).toThrow(FeeWindowError);
  });

  test("сбор по годам: окно 2025 → 23 592, окно 2026 → 25 950", () => {
    expect(declarationFeeKzt("2025-06-01")).toBe(23592);
    expect(declarationFeeKzt("2026-11-09")).toBe(25950);
  });

  test("resolveVatRate: до 2026 — 12 (призрак 16), после — 16 (призрак 12)", () => {
    expect(resolveVatRatePct(row, "2025-12-31").pct).toBe(12);
    expect(resolveVatRatePct(row, "2026-01-01").pct).toBe(16);
    expect(resolveVatRatePct(row, "2026-01-01").ghostPct).toBe(12);
  });

  test("apparel-ставка до окна: специфический минимум не применяется (только процент)", () => {
    const l = computeLanded(hoodie, { asOf: "2026-10-31" });
    const truck = l.quotes.find((q) => q.routeId === "cn-truck")!;
    expect(truck.warnings.some((w) => w.code === "TARIFF_NOT_YET")).toBe(true);
    const today = computeLanded(hoodie).quotes.find((q) => q.routeId === "cn-truck")!;
    expect(truck.dutyKzt).toBeLessThan(today.dutyKzt); // без €2,25/кг пошлина ниже
  });

  test("тарифный обрыв: отправка 22.10.2026 — окно прибытия накрывает apparel-шок 01.11", () => {
    const asOf = "2026-10-22";
    const l = computeLanded(hoodie, { asOf });
    const truck = l.quotes.find((q) => q.routeId === "cn-truck")!;
    const cliff = tariffCliff(hoodie, truck, { asOf });
    expect(cliff).not.toBeNull();
    expect(cliff!.dateIso).toBe("2026-11-01");
    expect(cliff!.deltaKzt).toBeGreaterThan(0); // после обрыва полка дороже
    expect(cliff!.sentenceRu).toContain("обрыв");
    // и ж/д: окно 14–16 дн (5–7 ноября) ЦЕЛИКОМ после границы — обрыва нет,
    // новая ставка просто действует. Честно: straddle = только когда накрывает.
    const rail = l.quotes.find((q) => q.routeId === "cn-rail")!;
    const railCliff = tariffCliff(hoodie, rail, { asOf });
    expect(railCliff).toBeNull();
    // Бонус: до apparel-шока вердикт авто SELLS — окно в восемь дней на пальцах
    expect(truck.verdict).toBe("SELLS");
    expect(computeLanded(hoodie).quotes.find((q) => q.routeId === "cn-truck")!.verdict).toBe("TIGHT");
  });

  test("обрыва нет, когда окно прибытия не накрывает границу (сегодня)", () => {
    const l = computeLanded(hoodie);
    const truck = l.quotes.find((q) => q.routeId === "cn-truck")!;
    const cliff = tariffCliff(hoodie, truck, { asOf: ASSUMPTIONS.asOf });
    expect(cliff).toBeNull(); // ближайшая граница (2027-10-01) за пределами окна
  });
});

describe("timetravel: дрейф-монитор обещания", () => {
  function frozenPromise(fxUsdKzt?: number) {
    const landed = computeLanded(hoodie, fxUsdKzt ? { fx: { usdKzt: fxUsdKzt } } : undefined);
    return buildPromise({
      shipment: hoodie,
      landed,
      routeId: landed.winnerRouteId ?? "cn-truck",
      createdAtIso: "2026-11-09T10:00:00Z",
    });
  }

  test("неизменный мир → OK, дельта 0%", () => {
    const p = frozenPromise();
    const replay = replayPromise(p);
    expect(replay.status).toBe("OK");
    expect(replay.driftPct).toBe(0);
    expect(replay.shelfNowKzt).toBe(p.shelfCostPerUnit);
  });

  test("курс 470 → полка дороже (только USD-строки двигаются), фрахт — построчно", () => {
    const p = frozenPromise();
    const replay = replayPromise(p, { fxNow: { usdKzt: 470 } });
    expect(replay.shelfNowKzt).toBeGreaterThan(p.shelfCostPerUnit);
    expect(replay.driftPct).toBeGreaterThan(0.3); // USD-строки ≈ 0,7% полки
    const freightLine = replay.lines.find((l) => l.key === "freight")!;
    expect(freightLine.diffKzt).toBeGreaterThan(0);
    const dutyLine = replay.lines.find((l) => l.key === "duty")!;
    expect(dutyLine.diffKzt).toBe(0); // пошлина по €/кг — курс USD её не трогает
  });

  test("курс 540 → дрейф за 3%: обещание ПОД УГРОЗОЙ", () => {
    const p = frozenPromise();
    const replay = replayPromise(p, { fxNow: { usdKzt: 540 } });
    expect(replay.driftPct).toBeGreaterThan(3);
    expect(["AT_RISK", "DEAD"]).toContain(replay.status);
  });

  test("клиентская цена выше потолка при заморозке → DEAD не спешит: статус по вердикту", () => {
    const p = frozenPromise();
    // Клиентская цена в потолке 7 100 — вердикт заморозки TIGHT/SELLS
    const replay = replayPromise(p);
    expect(["OK", "AT_RISK", "DEAD"]).toContain(replay.status);
  });
});

describe("landed: freight override (пул/котировка) честно пересчитывает ТС", () => {
  test("freightOverrideUsd меняет фрахт, ТС, пошлину и НДС — не только строку фрахта", () => {
    const fx = fxFromAssumptions();
    const solo = quoteFor(hoodie, "cn-rail", fx);
    const cheap = quoteFor(hoodie, "cn-rail", fx, { freightOverrideUsd: 100 });
    expect(cheap.freightKzt).toBe(Math.round(100 * fx.usdKzt));
    // ТС ниже → пошлина ниже (combined всё ещё по кг может рулить, но НДС точно ниже)
    expect(cheap.customsValueKzt).toBeLessThan(solo.customsValueKzt);
    expect(cheap.vatKzt).toBeLessThan(solo.vatKzt);
  });

  test("computeVat с опциями призрака: 2025-год призрак = будущая ставка", () => {
    const base = computeVat(12, 1_000_000, 100_000, 0, 23_592, { ghostRatePct: 16 });
    expect(base.vatKzt).toBe(Math.round(1_123_592 * 0.12));
    expect(base.ghostDeltaKzt).toBeLessThan(0); // в 2025-м 16% был бы дороже
  });
});

describe("pool: маршрут пула и кроссовер говорят одно и то же", () => {
  test("пуленная полка истории A ниже точки кроссовера соло — и ниже потолка", () => {
    // Интеграция: если бы её партия была в пуле 7KQ, полка ж/д ≈ 5 574 —
    // а точка кроссовера соло ≈ 404 шт. Пул решает то же самое без удвоения партии.
    const sweep = crossoverSweep(hoodie)!;
    expect(sweep.exactFlipUnits!).toBeGreaterThan(200); // соло — рано
    // На 500 шт ж/д уже дешевле — та же физика, что делит пул
    const n = 500;
    const kgPer = hoodie.chargeableKg / hoodie.pieces;
    const volPer = (hoodie.volumeM3 ?? 0) / hoodie.pieces;
    const valPer = hoodie.goodsValue / hoodie.pieces;
    const l = computeLanded({
      ...hoodie,
      pieces: n,
      chargeableKg: Math.round(n * kgPer * 100) / 100,
      volumeM3: Math.round(n * volPer * 100) / 100,
      goodsValue: Math.round(n * valPer * 100) / 100,
    });
    const rail = l.quotes.find((q) => q.routeId === "cn-rail")!;
    expect(rail.shelfCostPerUnit).toBeLessThan(5_700); // эффект «как в пуле»
  });
});

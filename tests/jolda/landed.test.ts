/**
 * Священные тесты лендед-коста.
 * 8. Дешёвый фрахт не побеждает на истории «Худи из Иу».
 * 7. DAP не дублирует фрахт; пошлина всё равно считается.
 * 6. Сбор 25 950 ₸ один раз на третьей стране.
 * 12. Округление: сумма строк = итог, полка не округляется дважды.
 * 9. Продовольствие + высокая очередь → СГОРИТ (мотор, не снапшот React).
 */
import { describe, expect, test } from "bun:test";
import {
  computeLanded,
  storyToShipment,
  getStory,
  getCatalogRow,
} from "@/engine";

describe("landed: cheapest freight loses on story A", () => {
  const story = getStory("hoodies")!;
  const landed = computeLanded(storyToShipment(story));
  const rail = landed.quotes.find((q) => q.routeId === "cn-rail")!;
  const truck = landed.quotes.find((q) => q.routeId === "cn-truck")!;

  test("rail pays the 500-kg minimum: at 180 kg its freight is MORE expensive than truck", () => {
    // Новый поворот честной модели: килограмм ж/д дешевле ($1,15 против $1,70),
    // но минимум оплачиваемого веса — 500 кг. Партия 180 кг платит как 500.
    expect(rail.freightKzt).toBe(Math.round(1.15 * 500 * 453));
    expect(rail.freightKzt).toBeGreaterThan(truck.freightKzt);
  });

  test("rail does NOT win: the rail minimum + longer transit kill the shelf at this size", () => {
    expect(rail.isWinner).toBe(false);
    expect(truck.isWinner).toBe(true);
    expect(truck.shelfCostPerUnit).toBeLessThan(rail.shelfCostPerUnit);
  });

  test("calibrated drama: truck is ВПРИТЫК, rail is НЕ ПРОДАЁТСЯ at ceiling 7 100 ₸", () => {
    expect(truck.verdict).toBe("TIGHT");
    expect(rail.verdict).toBe("NO_SELL");
    expect(truck.suggestedPrice).toBeGreaterThan(7100);
    expect(truck.suggestedPrice).toBeLessThanOrEqual(7100 * 1.05);
    expect(rail.suggestedPrice).toBeGreaterThan(7100 * 1.05);
  });

  test("waterfall shows the terminal share as a range, shelf uses the upper bound on the share", () => {
    const terminal = rail.waterfall.find((l) => l.key === "terminal")!;
    expect(terminal.rangeMinKzt).toBeDefined();
    expect(terminal.rangeMaxKzt).toBeDefined();
    expect(terminal.amountKzt).toBe(terminal.rangeMaxKzt);
  });

  test("«полка живая» marker exists and is unique", () => {
    expect(landed.quotes.filter((q) => q.isWinner).length).toBe(1);
  });
});

describe("landed: rounding policy", () => {
  const story = getStory("hoodies")!;
  const landed = computeLanded(storyToShipment(story));

  test("sum of non-included lines equals the total exactly", () => {
    for (const q of landed.quotes) {
      const sum = q.waterfall
        .filter((l) => !l.includedInGoods && l.key !== "customsValue")
        .reduce((s, l) => s + l.amountKzt, 0);
      expect(sum).toBe(q.totalKzt);
    }
  });

  test("shelf × units ≈ total within one rounding per unit, no double rounding", () => {
    for (const q of landed.quotes) {
      const diff = Math.abs(q.shelfCostPerUnit * q.units - q.totalKzt);
      expect(diff).toBeLessThanOrEqual(q.units);
    }
  });
});

describe("landed: DAP does not double count freight", () => {
  const story = getStory("ceramics")!;
  const landed = computeLanded(storyToShipment(story));
  const rail = landed.quotes.find((q) => q.routeId === "cn-rail")!;

  test("freight line is marked included-in-goods (already in supplier price)", () => {
    const freight = rail.waterfall.find((l) => l.key === "freight")!;
    expect(freight.includedInGoods).toBe(true);
  });

  test("terminal marked included under DAP; duty, VAT, fee, broker still counted", () => {
    const terminal = rail.waterfall.find((l) => l.key === "terminal")!;
    expect(terminal.includedInGoods).toBe(true);
    expect(rail.dutyKzt).toBe(Math.round(0.1 * rail.customsValueKzt));
    expect(rail.vatKzt).toBeGreaterThan(0);
    expect(rail.feeKzt).toBe(25_950);
    const broker = rail.waterfall.find((l) => l.key === "broker")!;
    expect(broker.includedInGoods).toBe(false);
  });

  test("CV = goods price only (DAP), and Almaty→Shymkent gap is a separate last-mile line", () => {
    const goods = rail.waterfall.find((l) => l.key === "goods")!;
    expect(rail.customsValueKzt).toBe(goods.amountKzt);
    const lastMile = rail.waterfall.find((l) => l.key === "lastMile")!;
    expect(lastMile.amountKzt).toBe(Math.round(350 * 453));
  });

  test("calm verdict: ceramics SELLS (не каждая история — пожар)", () => {
    expect(rail.verdict).toBe("SELLS");
  });
});

describe("landed: declaration fee appears once, third country only", () => {
  test("fee 25 950 ₸ counted once on CN routes", () => {
    const story = getStory("hoodies")!;
    const landed = computeLanded(storyToShipment(story));
    for (const q of landed.quotes) {
      const feeLines = q.waterfall.filter((l) => l.key === "fee");
      expect(feeLines.length).toBe(1);
      expect(q.feeKzt).toBe(25_950);
    }
  });

  test("fee also applies to UZ (not an EAEU member for these purposes)", () => {
    const story = getStory("grapes")!;
    const landed = computeLanded(storyToShipment(story));
    expect(landed.quotes[0].feeKzt).toBe(25_950);
  });

  test("fee is inside the VAT base (ст. 466(1))", () => {
    const story = getStory("hoodies")!;
    const landed = computeLanded(storyToShipment(story));
    const truck = landed.quotes.find((q) => q.routeId === "cn-truck")!;
    const expectedVat = Math.round(
      0.16 * (truck.customsValueKzt + truck.dutyKzt + truck.feeKzt),
    );
    expect(truck.vatKzt).toBe(expectedVat);
  });
});

describe("landed: produce burns on a long queue", () => {
  const story = getStory("grapes")!;
  const ship = storyToShipment(story);

  test("Konysbayeva high strain (up to 72 h) → СГОРИТ, reserve > 0", () => {
    const landed = computeLanded(ship);
    const q = landed.quotes.find((x) => x.routeId === "uz-truck")!;
    expect(q.verdict).toBe("BURN");
    const spoil = q.waterfall.find((l) => l.key === "spoilage");
    expect(spoil).toBeDefined();
    expect(spoil!.amountKzt).toBeGreaterThan(0);
  });

  test("same grapes via Kaplanbek (6–24 h) → no burn, полка живая", () => {
    const landed = computeLanded({ ...ship, uzPostId: "kaplanbek" });
    const q = landed.quotes.find((x) => x.routeId === "uz-truck")!;
    expect(q.verdict).not.toBe("BURN");
    expect(q.postId).toBe("kaplanbek");
    // Kaplanbek shelf must be materially cheaper than burning route
    const burnQuote = computeLanded(ship).quotes.find((x) => x.routeId === "uz-truck")!;
    expect(q.shelfCostPerUnit).toBeLessThan(burnQuote.shelfCostPerUnit);
  });
});

describe("landed: container-like lot switches copy", () => {
  test("≥ 8 000 kg on rail raises the container flag", () => {
    const story = getStory("hoodies")!;
    const ship = storyToShipment(story);
    const landed = computeLanded({
      ...ship,
      pieces: 9000,
      chargeableKg: 9000,
      goodsValue: 9000 * 45,
      bazaarCeiling: null,
    });
    const rail = landed.quotes.find((q) => q.routeId === "cn-rail")!;
    expect(rail.containerLike).toBe(true);
    expect(rail.riskSentenceRu).toContain("контейнер");
  });
});

describe("landed: origin cert evidence states recompute immediately", () => {
  test("promised cert → MFN duty; verified cert → 0 and better shelf", () => {
    const story = getStory("grapes")!;
    const ship = storyToShipment(story); // фикстура: сертификат обещан
    const promised = computeLanded(ship).quotes[0];
    const verified = computeLanded({ ...ship, originCertState: "verified" }).quotes[0];
    expect(promised.dutyKzt).toBeGreaterThan(0); // обещанный ≠ выданный
    expect(verified.dutyKzt).toBe(0);
    expect(verified.shelfCostPerUnit).toBeLessThan(promised.shelfCostPerUnit);
  });
});

describe("landed: volumetric weight vs customs weight (два разных килограмма)", () => {
  test("story A (180 kg, 0.9 m³) — паритет: объёмный вес равен факту, числа не меняются", () => {
    const story = getStory("hoodies")!;
    const landed = computeLanded(storyToShipment(story));
    const truck = landed.quotes.find((q) => q.routeId === "cn-truck")!;
    // 1,7 × 180 кг = 306 USD — фрахт по факту (объёмный 0,9×200 = 180 — паритет)
    expect(truck.freightKzt).toBe(Math.round(306 * 453));
    // Пошлина — по фактическому весу, не по объёмному
    expect(truck.dutyKzt).toBe(Math.round(2.25 * 180 * 495));
  });

  test("ceramics (400 kg, 2.2 m³) — фрахт по объёмному 440 кг, пошлина по факту 400", () => {
    const story = getStory("ceramics")!;
    const landed = computeLanded(storyToShipment(story));
    const truck = landed.quotes.find((q) => q.routeId === "cn-truck")!;
    // 1,7 × max(400; 2,2×200=440) = 748 USD × 453 = 338 844
    expect(truck.freightKzt).toBe(Math.round(748 * 453));
    // Пошлина 10% от ТС — а не по объёмному килограмму
    expect(truck.dutyKzt).toBe(Math.round(0.1 * truck.customsValueKzt));
  });
});

describe("landed: terminal share is honest — м³-доля контейнера, не весь контейнер", () => {
  const story = getStory("hoodies")!;
  const ship = storyToShipment(story);

  test("shelf keeps the upper bound ON THE SHARE; fair (contract) share shown alongside", () => {
    const rail = computeLanded(ship).quotes.find((q) => q.routeId === "cn-rail")!;
    // Терминал = $65 обработка консигнации + (0,9 м³ / 68 м³) × вилка $90–235.
    // Вся ставка контейнера больше НЕ ложится на партию 0,9 м³.
    const share = 0.9 / 68;
    expect(rail.terminalKzt).toBe(Math.round((65 + share * 235) * 453));
    expect(rail.terminalFairKzt).toBe(Math.round((65 + share * 90) * 453));
    expect(rail.terminalSharePct).toBeCloseTo(share, 6);
    expect(rail.terminalKzt).toBeLessThan(Math.round(100 * 453)); // не «весь контейнер»
    const line = rail.waterfall.find((l) => l.key === "terminal")!;
    expect(line.fairKzt).toBe(Math.round((65 + share * 90) * 453));
    expect(line.rangeMinKzt).toBeDefined();
    expect(line.rangeMaxKzt).toBeDefined();
  });

  test("unknown volume keeps the full container fee — with a visible warning, not silently", () => {
    const noVol = computeLanded({ ...ship, volumeM3: null });
    const rail = noVol.quotes.find((q) => q.routeId === "cn-rail")!;
    expect(rail.terminalSharePct).toBeNull();
    expect(rail.terminalKzt).toBe(Math.round((65 + 235) * 453)); // вся вилка на партию
    expect(rail.warnings.find((w) => w.code === "VOLUME_UNKNOWN")).toBeDefined();
  });

  test("объём переворачивает коридор: на 500 шт ж/д дешевле авто по полке", () => {
    const bigger = computeLanded({
      ...ship,
      pieces: 500,
      chargeableKg: 450,
      volumeM3: 2.25,
      goodsValue: 500 * 45,
    });
    const rail = bigger.quotes.find((q) => q.routeId === "cn-rail")!;
    const truck = bigger.quotes.find((q) => q.routeId === "cn-truck")!;
    expect(rail.shelfCostPerUnit).toBeLessThan(truck.shelfCostPerUnit);
    expect(bigger.winnerRouteId).toBe("cn-rail");
  });
});

describe("landed: guards against nonsense inputs", () => {
  test("zero units → вердикт НЕ ПРОДАЁТСЯ с честной причиной, а не «0 ₸ помещается»", () => {
    const story = getStory("hoodies")!;
    const landed = computeLanded({ ...storyToShipment(story), pieces: 0 });
    for (const q of landed.quotes) {
      expect(q.verdict).toBe("NO_SELL");
      expect(q.verdictReasonRu).toContain("Количество единиц");
    }
  });

  test("closed post (Жибек Жолы) never gets a queue: fallback + warning", () => {
    const story = getStory("grapes")!;
    const landed = computeLanded({ ...storyToShipment(story), uzPostId: "zhibekzholy" });
    const q = landed.quotes.find((x) => x.routeId === "uz-truck")!;
    expect(q.postId).not.toBe("zhibekzholy");
    expect(q.warnings.find((w) => w.code === "POST_UNAVAILABLE")).toBeDefined();
  });

  test("queue override changes idle cost, ETA and verdict", () => {
    const story = getStory("grapes")!;
    const ship = { ...storyToShipment(story), uzPostId: "kaplanbek" as const };
    const base = computeLanded(ship).quotes.find((q) => q.routeId === "uz-truck")!;
    const heavy = computeLanded(ship, { queueHoursHighOverride: 72 }).quotes.find((q) => q.routeId === "uz-truck")!;
    expect(heavy.queueIdleKzt).toBeGreaterThan(base.queueIdleKzt);
    expect(heavy.queueHoursHigh).toBe(72);
    expect(heavy.verdict).toBe("BURN"); // 72 ч > 48: виноград не ждёт
    expect(heavy.eta.p90Days).toBeGreaterThan(base.eta.p10Days);
  });
});

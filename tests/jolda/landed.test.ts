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

  test("rail has the cheapest freight", () => {
    expect(rail.freightKzt).toBeLessThan(truck.freightKzt);
  });

  test("rail does NOT win: terminal lottery + combined duty + 16% VAT kill the shelf", () => {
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

  test("waterfall shows the terminal lottery as a range, shelf uses the upper bound", () => {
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

describe("landed: origin cert toggle recomputes immediately", () => {
  test("grapes without cert get MFN duty and worse shelf", () => {
    const story = getStory("grapes")!;
    const ship = storyToShipment(story);
    const withCert = computeLanded(ship).quotes[0];
    const noCert = computeLanded({ ...ship, originCert: false }).quotes[0];
    expect(withCert.dutyKzt).toBe(0);
    expect(noCert.dutyKzt).toBeGreaterThan(0);
    expect(noCert.shelfCostPerUnit).toBeGreaterThan(withCert.shelfCostPerUnit);
  });
});

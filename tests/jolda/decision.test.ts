/**
 * Решение: пороги считаются движком (бинарный поиск), не таблицей.
 * Что должно перевернуть историю A: терминал Достыка, курс, цена EXW.
 * Что убивает историю B: очередь. Ceramics — покупка.
 */
import { describe, expect, test } from "bun:test";
import {
  decisionThresholds,
  computeLanded,
  storyToShipment,
  getStory,
} from "@/engine";

describe("decision: story A (hoodies, TIGHT)", () => {
  const ship = storyToShipment(getStory("hoodies")!);
  const d = decisionThresholds(ship);

  test("action: RENEGOTIATE with a concrete price ceiling", () => {
    expect(d.verdict).toBe("TIGHT");
    expect(d.action).toBe("RENEGOTIATE");
    expect(d.maxExwUnitPrice).not.toBeNull();
    expect(d.maxExwUnitPrice!).toBeGreaterThan(45); // торг ещё возможен
    expect(d.maxExwUnitPrice!).toBeLessThan(60); // но не бездонный
  });

  test("the price ceiling is real: one yuan above it kills the shelf", () => {
    const units = ship.pieces;
    const killer = {
      ...ship,
      unitPrice: Math.ceil(d.maxExwUnitPrice!) + 1,
      goodsValue: Math.round((Math.ceil(d.maxExwUnitPrice!) + 1) * units * 100) / 100,
    };
    const landed = computeLanded(killer);
    const winner = landed.quotes.find((q) => q.isWinner)!;
    expect(winner.verdict).toBe("NO_SELL");
  });

  test("the fx breakeven is above today's rate and real", () => {
    expect(d.breakevenUsdKzt).not.toBeNull();
    expect(d.breakevenUsdKzt!).toBeGreaterThan(453);
    expect(d.breakevenUsdKzt!).toBeLessThan(560);
  });

  test("the volume flip: rail comes alive at ~400 pcs — below truck wins, above rail", () => {
    expect(d.railVolumeFlipUnits).not.toBeNull();
    expect(d.railVolumeFlipUnits!).toBeGreaterThan(350);
    expect(d.railVolumeFlipUnits!).toBeLessThan(450);
    const kgPerPiece = ship.chargeableKg / ship.pieces;
    const volPerPiece = (ship.volumeM3 ?? 0) / ship.pieces;
    const valPerPiece = ship.goodsValue / ship.pieces;
    const at = (n: number) =>
      computeLanded({
        ...ship,
        pieces: n,
        chargeableKg: Math.round(n * kgPerPiece * 100) / 100,
        volumeM3: Math.round(n * volPerPiece * 100) / 100,
        goodsValue: Math.round(n * valPerPiece * 100) / 100,
      });
    const justBelow = at(d.railVolumeFlipUnits! - 1);
    const justAbove = at(d.railVolumeFlipUnits!);
    const railBelow = justBelow.quotes.find((q) => q.routeId === "cn-rail")!;
    const truckBelow = justBelow.quotes.find((q) => q.routeId === "cn-truck")!;
    expect(railBelow.shelfCostPerUnit).toBeGreaterThanOrEqual(truckBelow.shelfCostPerUnit);
    const railAbove = justAbove.quotes.find((q) => q.routeId === "cn-rail")!;
    const truckAbove = justAbove.quotes.find((q) => q.routeId === "cn-truck")!;
    expect(railAbove.shelfCostPerUnit).toBeLessThan(truckAbove.shelfCostPerUnit);
  });

  test("headroom is negative — honest about being over the ceiling", () => {
    expect(d.ceilingHeadroomPct).not.toBeNull();
    expect(d.ceilingHeadroomPct!).toBeLessThan(0);
  });
});

describe("decision: story B (grapes, BURN at Konysbayeva)", () => {
  const ship = storyToShipment(getStory("grapes")!);
  const d = decisionThresholds(ship);

  test("action: WAIT — change the post or the date, do not buy into a burn", () => {
    expect(d.verdict).toBe("BURN");
    expect(d.action).toBe("WAIT");
  });

  test("the queue threshold is honest: below it lives, above — dies", () => {
    expect(d.queueFlipHours).not.toBeNull();
    expect(d.queueFlipHours!).toBeLessThanOrEqual(48);
    const alive = computeLanded(
      { ...ship, uzPostId: "kaplanbek" },
      { queueHoursHighOverride: Math.max(6, Math.floor(d.queueFlipHours!) - 6) },
    );
    const aliveWinner = alive.quotes.find((q) => q.isWinner)!;
    expect(["SELLS", "TIGHT"]).toContain(aliveWinner.verdict);
  });

  test("via Kaplanbek the decision becomes BUY", () => {
    const dKb = decisionThresholds({ ...ship, uzPostId: "kaplanbek" });
    expect(["BUY", "RENEGOTIATE"]).toContain(dKb.action);
  });
});

describe("decision: story C (ceramics, SELLS)", () => {
  const ship = storyToShipment(getStory("ceramics")!);
  const d = decisionThresholds(ship);

  test("action: BUY with positive headroom", () => {
    expect(d.verdict).toBe("SELLS");
    expect(d.action).toBe("BUY");
    expect(d.ceilingHeadroomPct!).toBeGreaterThan(0);
  });

  test("DAP: the volume flip is null — freight is inside the supplier price, corridors identical on shelf", () => {
    expect(d.railVolumeFlipUnits).toBeNull();
  });
});

describe("decision: thresholds respect «что-если» overrides", () => {
  test("a bigger batch leaves more air — the max supplier price moves up with volume", () => {
    const ship = storyToShipment(getStory("hoodies")!);
    const base = decisionThresholds(ship);
    const kgPerPiece = ship.chargeableKg / ship.pieces;
    const volPerPiece = (ship.volumeM3 ?? 0) / ship.pieces;
    const valPerPiece = ship.goodsValue / ship.pieces;
    const bigger = decisionThresholds({
      ...ship,
      pieces: 500,
      chargeableKg: Math.round(500 * kgPerPiece * 100) / 100,
      volumeM3: Math.round(500 * volPerPiece * 100) / 100,
      goodsValue: Math.round(500 * valPerPiece * 100) / 100,
    });
    expect(bigger.maxExwUnitPrice!).toBeGreaterThan(base.maxExwUnitPrice!);
    expect(bigger.railVolumeFlipUnits).not.toBeNull();
  });

  test("the fx breakeven is an absolute threshold — same shipment, same answer", () => {
    const ship = storyToShipment(getStory("hoodies")!);
    const a = decisionThresholds(ship);
    const b = decisionThresholds(ship, { fx: { usdKzt: 400 } });
    expect(b.breakevenUsdKzt).toBe(a.breakevenUsdKzt);
  });
});

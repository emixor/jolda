/** Быстрая дымовая проверка движка до полного набора тестов. */
import { describe, expect, test } from "bun:test";
import {
  computeLanded,
  storyToShipment,
  getStory,
  computeDuty,
  getCatalogRow,
  fxFromAssumptions,
  computeVat,
} from "@/engine";

describe("smoke", () => {
  test("engine loads and computes story A", () => {
    const story = getStory("hoodies");
    if (!story) throw new Error("story missing");
    const shipment = storyToShipment(story);
    const landed = computeLanded(shipment);
    expect(landed.quotes.length).toBe(2);
    const winner = landed.quotes.find((q) => q.isWinner);
    console.log(
      "STORY A:",
      landed.quotes.map(
        (q) =>
          `${q.routeId}: shelf=${q.shelfCostPerUnit} suggested=${q.suggestedPrice} verdict=${q.verdict} win=${q.isWinner} freight=${q.freightKzt}`,
      ),
    );
    expect(winner).toBeDefined();
  });

  test("stories B and C compute", () => {
    for (const id of ["grapes", "ceramics"]) {
      const story = getStory(id);
      if (!story) throw new Error(`story ${id} missing`);
      const landed = computeLanded(storyToShipment(story));
      console.log(
        `STORY ${id}:`,
        landed.quotes.map(
          (q) =>
            `${q.routeId}/${q.postId ?? "-"}: shelf=${q.shelfCostPerUnit} verdict=${q.verdict} win=${q.isWinner}`,
        ),
      );
      expect(landed.quotes.length).toBeGreaterThan(0);
    }
  });

  test("sacred combined duty", () => {
    const row = getCatalogRow("hoodie");
    const fx = fxFromAssumptions();
    const cvKzt = 10_000 * fx.eurKzt; // €10 000
    const duty = computeDuty(row, "CN", "none", cvKzt, 1000, fx, "2026-11-09");
    const dutyEur = duty.dutyKzt / fx.eurKzt;
    expect(dutyEur).toBe(2250);
  });

  test("sacred VAT no-fee case", () => {
    const fx = fxFromAssumptions();
    const cv = 50_000 * fx.usdKzt;
    const duty = Math.round(cv * 0.1);
    const vat = computeVat(16, cv, duty, 0, 0);
    expect(vat.vatKzt / fx.usdKzt).toBe(8800);
  });
});

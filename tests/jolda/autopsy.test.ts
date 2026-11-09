/**
 * Вскрытие: призраки, перевес, несходящийся итог, перерасчёт пошлины.
 * Чистый счёт флагов не поднимает.
 */
import { describe, expect, test } from "bun:test";
import {
  runAutopsy,
  parseInvoice,
  buildPromise,
  computeLanded,
  storyToShipment,
  getStory,
  INVOICES,
} from "@/engine";

function promiseForStoryA() {
  const story = getStory("hoodies")!;
  const shipment = storyToShipment(story);
  const landed = computeLanded(shipment);
  return buildPromise({
    shipment,
    landed,
    routeId: landed.winnerRouteId!,
  });
}

describe("autopsy: parser is deterministic", () => {
  test("fixture FF-112 parses: 9 lines, weight 191, total 691 425", () => {
    const fixture = INVOICES.invoices.find((i) => i.id === "arba-freight-112")!;
    const parsed = parseInvoice(fixture.text);
    expect(parsed.lines.length).toBe(9);
    expect(parsed.weightKg).toBe(191);
    expect(parsed.totalLineKzt).toBe(691_425);
    expect(parsed.linesSumKzt).toBe(682_463);
  });

  test("classification: экспедирование и «сбор за оформление» are unknown → phantoms", () => {
    const fixture = INVOICES.invoices.find((i) => i.id === "arba-freight-112")!;
    const parsed = parseInvoice(fixture.text);
    const phantom = parsed.lines.filter((l) => l.category === "unknown");
    expect(phantom.length).toBe(2);
    expect(phantom.map((p) => p.amountKzt).sort()).toEqual([12_000, 25_000]);
  });
});

describe("autopsy: the messy invoice", () => {
  const promise = promiseForStoryA();
  const fixture = INVOICES.invoices.find((i) => i.id === "arba-freight-112")!;
  const result = runAutopsy(promise, fixture.text);

  test("promise is built on the winning truck route", () => {
    expect(promise.routeId).toBe("cn-truck");
    expect(promise.shipment.chargeableKg).toBe(180);
  });

  test("phantom lines flagged in risk red", () => {
    const phantoms = result.flags.filter((f) => f.code === "PHANTOM_LINE");
    expect(phantoms.length).toBe(2);
    expect(phantoms.reduce((s, f) => s + f.amountKzt, 0)).toBe(37_000);
  });

  test("terminal above promised flat rate flagged", () => {
    const flag = result.flags.find((f) => f.code === "TERMINAL_ABOVE_PROMISED");
    expect(flag).toBeDefined();
    expect(flag!.amountKzt).toBe(71_500 - 31_710);
  });

  test("weight +6,1% over promise flagged", () => {
    const flag = result.flags.find((f) => f.code === "WEIGHT_ABOVE_PROMISED");
    expect(flag).toBeDefined();
    expect(flag!.textRu).toContain("191");
  });

  test("duty recomputed on the invoice's own weight mismatches", () => {
    const flag = result.flags.find((f) => f.code === "DUTY_RECOMPUTE_MISMATCH");
    expect(flag).toBeDefined();
    // 2,25 €/кг × 191 кг × 495 = 212 726 против 200 475 в счёте — риск доплаты 12 251 ₸
    expect(Math.round(2.25 * 191 * 495) - 200_475).toBeGreaterThan(10_000);
  });

  test("total is not the sum of lines — the oldest trick flagged", () => {
    const flag = result.flags.find((f) => f.code === "TOTAL_NOT_SUM_OF_LINES");
    expect(flag).toBeDefined();
    expect(flag!.amountKzt).toBe(691_425 - 682_463);
  });

  test("net «вас тихо подвинули» sums phantoms + overages + total trick", () => {
    expect(result.netShiftedKzt).toBe(37_000 + (71_500 - 31_710) + (691_425 - 682_463));
    expect(result.paragraphRu).toContain("тихо подвинули");
  });

  test("paragraph template works without any LLM", () => {
    expect(result.paragraphRu.length).toBeGreaterThan(120);
    expect(result.paragraphRu).toContain(promise.publicId);
  });
});

describe("autopsy: a clean invoice flags nothing", () => {
  const promise = promiseForStoryA();
  const clean = INVOICES.invoices.find((i) => i.id === "clean-freight-113")!;
  const result = runAutopsy(promise, clean.text);

  test("no flags at all", () => {
    expect(result.flags.length).toBe(0);
  });

  test("net shift is zero, paragraph confirms", () => {
    expect(result.netShiftedKzt).toBe(0);
    expect(result.paragraphRu).toContain("сошёлся");
  });
});

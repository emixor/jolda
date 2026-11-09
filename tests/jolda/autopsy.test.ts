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

describe("autopsy: honest invoices on OTHER stories must not be falsely flagged", () => {
  test("DAP ceramics: duty/VAT recompute follows the DAP rule — no false mismatch", () => {
    const story = getStory("ceramics")!;
    const shipment = storyToShipment(story);
    const landed = computeLanded(shipment);
    // Честный счёт: ровно те же цифры, что посчитал движок для DAP
    const p = buildPromise({ shipment, landed, routeId: "cn-rail" });
    const invoice = [
      "СЧЁТ № DAP-1",
      "Вес по накладной: 400 кг",
      `Пошлина ............................. ${p.dutyKzt} ₸`,
      `НДС 16% ............................. ${p.vatKzt} ₸`,
      `Брокер .............................. ${p.brokerKzt} ₸`,
      `Последняя миля ...................... ${p.lastMileKzt} ₸`,
      `ИТОГО ............................... ${p.dutyKzt + p.vatKzt + p.brokerKzt + p.lastMileKzt} ₸`,
    ].join("\n");
    const r = runAutopsy(p, invoice);
    expect(r.flags.filter((f) => f.code.includes("RECOMPUTE"))).toEqual([]);
    expect(r.netShiftedKzt).toBe(0);
  });

  test("EXW + insurance: insurance is in the recompute base — no false VAT mismatch", () => {
    const story = getStory("hoodies")!;
    const shipment = { ...storyToShipment(story), insuranceOn: true };
    const landed = computeLanded(shipment);
    const truck = landed.quotes.find((q) => q.routeId === "cn-truck")!;
    const p = buildPromise({ shipment, landed, routeId: "cn-truck" });
    const invoice = [
      "СЧЁТ № INS-1",
      "Вес по накладной: 180 кг",
      `Фрахт ............................... ${truck.freightKzt} ₸`,
      `Пошлина ............................. ${p.dutyKzt} ₸`,
      `НДС 16% ............................. ${p.vatKzt} ₸`,
      `Брокер .............................. ${p.brokerKzt} ₸`,
      `ИТОГО ............................... ${truck.freightKzt + p.dutyKzt + p.vatKzt + p.brokerKzt} ₸`,
    ].join("\n");
    const r = runAutopsy(p, invoice);
    expect(r.flags.filter((f) => f.code.includes("RECOMPUTE"))).toEqual([]);
  });

  test("UZ 2000 kg: the >1500 kg freight overage is expected — no false shift", () => {
    const story = getStory("grapes")!;
    const shipment = {
      ...storyToShipment(story),
      pieces: 2000,
      chargeableKg: 2000,
      goodsValue: 18_000_000,
      uzPostId: "kaplanbek" as const,
      originCertState: "verified" as const,
    };
    const landed = computeLanded(shipment);
    const p = buildPromise({ shipment, landed, routeId: "uz-truck" });
    // 180 + 0,08 × 500 = 220 USD — честная плоская ставка с перевесом
    expect(p.freightKzt).toBe(Math.round(220 * 453));
    const invoice = [
      "СЧЁТ № UZ-2000",
      "Вес по накладной: 2000 кг",
      `Фрахт Ташкент — Шымкент ............. ${p.freightKzt} ₸`,
      `Простой на посту .................... ${p.queueIdleKzt} ₸`,
      `Пошлина ............................. ${p.dutyKzt} ₸`,
      `НДС 16% ............................. ${p.vatKzt} ₸`,
      `ИТОГО ............................... ${p.freightKzt + p.queueIdleKzt + p.dutyKzt + p.vatKzt} ₸`,
    ].join("\n");
    const r = runAutopsy(p, invoice);
    expect(r.flags.filter((f) => f.code === "PHANTOM_LINE")).toEqual([]);
    expect(r.netShiftedKzt).toBe(0);
  });

  test("«Простой на посту» is a known line, not a phantom — even re-invoiced verbatim", () => {
    const story = getStory("grapes")!;
    const shipment = { ...storyToShipment(story), uzPostId: "kaplanbek" as const, originCertState: "verified" as const };
    const landed = computeLanded(shipment);
    const p = buildPromise({ shipment, landed, routeId: "uz-truck" });
    expect(p.queueIdleKzt).toBeGreaterThan(0);
    const invoice = [
      "СЧЁТ № UZ-KB",
      "Вес по накладной: 800 кг",
      `Простой на посту .................... ${p.queueIdleKzt} ₸`,
      `ИТОГО ............................... ${p.queueIdleKzt} ₸`,
    ].join("\n");
    const r = runAutopsy(p, invoice);
    expect(r.flags.filter((f) => f.code === "PHANTOM_LINE")).toEqual([]);
    const row = r.table.find((t) => t.labelRu === "Простой на посту");
    expect(row).toBeDefined();
    expect(row!.diffKzt).toBe(0);
  });

  test("plain-space lines without dot leaders still parse («Терминал 71 500 ₸»)", () => {
    const parsed = parseInvoice("Терминал 71 500 ₸\nХранение 12 000 ₸");
    expect(parsed.lines.length).toBe(2);
    expect(parsed.lines[0].amountKzt).toBe(71_500);
    expect(parsed.lines[1].amountKzt).toBe(12_000);
  });

  test("dates in the header are not parsed as amounts (no phantom «2026 ₸»)", () => {
    const parsed = parseInvoice("СЧЁТ № FF-112 от 04.11.2026\nФрахт ................ 100 000 ₸");
    expect(parsed.lines.length).toBe(1);
    expect(parsed.lines[0].amountKzt).toBe(100_000);
  });

  test("every flag carries a suggested cause for the talk with the forwarder", () => {
    const promise = promiseForStoryA();
    const fixture = INVOICES.invoices.find((i) => i.id === "arba-freight-112")!;
    const r = runAutopsy(promise, fixture.text);
    expect(r.flags.length).toBeGreaterThan(0);
    for (const f of r.flags) {
      expect(f.suggestedCauseRu).toBeTruthy();
    }
  });
});

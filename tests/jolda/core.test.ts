/**
 * Деньги, обещания, календарь/ловушка, отсрочка, развилка, монте-карло.
 */
import { describe, expect, test } from "bun:test";
import {
  roundKzt,
  formatKzt,
  fingerprint,
  convertToKzt,
  fxFromAssumptions,
  buildPromise,
  promiseClientText,
  promiseOwnerText,
  computeLanded,
  storyToShipment,
  getStory,
  buildCalendar,
  computeTrap,
  computeDeferral,
  interestFreeNote,
  forkCandidates,
  monteCarloEta,
  getCatalogRow,
  computeDelay,
  ASSUMPTIONS,
} from "@/engine";

const fx = fxFromAssumptions();

describe("money", () => {
  test("round half up, no float drift on .5", () => {
    expect(roundKzt(2.5)).toBe(3);
    expect(roundKzt(7202.5)).toBe(7203);
    expect(roundKtzCheck()).toBe(true);
  });
  function roundKtzCheck() {
    // 0,1+0,2 класса проблемы не протекают: округление один раз на строку
    const lines = [roundKzt(0.1 * 3), roundKzt(0.2 * 3)];
    return lines[0] + lines[1] === 0 + 1;
  }

  test("formatKzt uses thin spaces in thousands", () => {
    expect(formatKzt(12500)).toContain("12");
    expect(formatKzt(12500).replace(/[\s\u00a0\u2009]/g, "")).toBe("12500₸");
  });

  test("fingerprint is deterministic and sensitive", () => {
    expect(fingerprint("abc")).toBe(fingerprint("abc"));
    expect(fingerprint("abc")).not.toBe(fingerprint("abd"));
  });

  test("convertToKzt for all currencies", () => {
    expect(convertToKzt(100, "USD", fx)).toBe(45_300);
    expect(convertToKzt(100, "CNY", fx)).toBe(6_300);
    expect(convertToKzt(100, "EUR", fx)).toBe(49_500);
    expect(convertToKzt(100, "KZT", fx)).toBe(100);
    expect(convertToKzt(100_000, "UZS", fx)).toBe(3_600);
  });
});

describe("promise: frozen quote", () => {
  function makePromise() {
    const story = getStory("hoodies")!;
    const shipment = storyToShipment(story);
    const landed = computeLanded(shipment);
    return buildPromise({ shipment, landed, routeId: landed.winnerRouteId! });
  }

  test("valid for 48 hours from creation", () => {
    const p = makePromise();
    const validMs = new Date(p.validUntilIso).getTime() - new Date(p.createdAtIso).getTime();
    expect(validMs).toBe(48 * 3600 * 1000);
  });

  test("client face hides cost and margin; owner face shows them", () => {
    const p = makePromise();
    const client = promiseClientText(p, "Худи");
    const owner = promiseOwnerText(p, "Худи");
    expect(client).not.toContain(p.shelfCostPerUnit.toLocaleString("ru-RU"));
    expect(client).toContain("Цена для вас");
    expect(owner).toContain("Себестоимость полки");
    expect(owner).toContain("маржа");
    expect(owner).toContain(p.fingerprint);
  });

  test("client price defaults to bazaar ceiling when suggested overshoots it", () => {
    const p = makePromise(); // история A: suggested 7 333 > потолок 7 100
    expect(p.suggestedPrice).toBeGreaterThan(7100);
    expect(p.clientPrice).toBe(7100);
  });

  test("fingerprint changes when the deal changes (versioning is honest)", () => {
    const story = getStory("hoodies")!;
    const shipment = storyToShipment(story);
    const landed = computeLanded(shipment);
    const p1 = buildPromise({ shipment, landed, routeId: "cn-truck", version: 1 });
    const p2 = buildPromise({
      shipment: { ...shipment, goodsValue: 8400 }, // выбили 42 юаня/шт
      landed,
      routeId: "cn-truck",
      version: 2,
      parentPublicId: p1.publicId,
    });
    expect(p1.fingerprint).not.toBe(p2.fingerprint);
    expect(p2.version).toBe(2);
    expect(p2.parentPublicId).toBe(p1.publicId);
  });

  test("promise snapshot freezes FX and tariff version", () => {
    const p = makePromise();
    expect(p.fx.usdKzt).toBe(ASSUMPTIONS.fx.usdKzt);
    expect(p.tariffVersion).toBe(ASSUMPTIONS.tariffVersion);
    // Для автодороги из Китая очередь не моделируется — честный null, не выдумка
    expect(p.queueAssumptionHours).toBeNull();
  });

  test("UZ promise freezes the queue assumption", () => {
    const story = getStory("grapes")!;
    const shipment = storyToShipment(story);
    const landed = computeLanded(shipment);
    const p = buildPromise({ shipment, landed, routeId: "uz-truck" });
    expect(p.queueAssumptionHours).toBe(72);
  });
});

describe("calendar and capital trap", () => {
  const story = getStory("hoodies")!;
  const shipment = storyToShipment(story);
  const landed = computeLanded(shipment);
  const winner = landed.quotes.find((q) => q.isWinner)!;

  test("three wallet stops: supplier → border (duty+VAT+fee) → warehouse", () => {
    const cal = buildCalendar(shipment, winner);
    expect(cal.map((c) => c.key)).toEqual(["supplier", "border", "warehouse"]);
    expect(cal[1].amountKzt).toBe(winner.dutyKzt + winner.vatKzt + winner.feeKzt);
    expect(cal[0].dayOffset).toBe(0); // EXW: платим сегодня
  });

  test("trap: деньги спят — one investor-grade line", () => {
    const trap = computeTrap(shipment, winner);
    // Центр окна P10–P90 — тот же, из чего обещание и календарь
    const days = Math.round(((winner.eta.p90Days + winner.eta.p10Days) / 2) * 10) / 10;
    const expected = Math.round((winner.totalKzt * 18) / 100 / 365 * days);
    expect(trap.trappedKzt).toBe(expected);
    expect(trap.formulaRu).toContain("Деньги спят");
    expect(trap.formulaRu).toContain("P10–P90");
  });

  test("DAP pushes supplier payment later (less trap, more risk)", () => {
    const dap = { ...shipment, incoterm: "DAP" as const };
    const dapLanded = computeLanded(dap);
    const dapWinner = dapLanded.quotes.find((q) => q.isWinner)!;
    const cal = buildCalendar(dap, dapWinner);
    expect(cal[0].dayOffset).toBeGreaterThan(0);
  });
});

describe("deferral: golden tests", () => {
  test("10 000 000 ₸ × 16,75%/360 × 30 дн = 139 583 ₸", () => {
    const d = computeDeferral(10_000_000, 30);
    expect(d.interestKzt).toBe(139_583);
  });

  test("10 000 000 ₸ × 16,75%/360 × 180 дн = 837 500 ₸", () => {
    const d = computeDeferral(10_000_000, 180);
    expect(d.interestKzt).toBe(837_500);
  });

  test("interest-free window note is honest about the five grounds", () => {
    expect(interestFreeNote(90)).toContain("пяти оснований");
  });
});

describe("fork: transparent keyword candidates", () => {
  test("hoodie story returns hoodie first, only catalog rows, deltas computed", () => {
    const story = getStory("hoodies")!;
    const cands = forkCandidates(storyToShipment(story));
    expect(cands.length).toBeGreaterThan(1);
    expect(cands[0].row.id).toBe("hoodie");
    // Кандидаты — только из каталога
    for (const c of cands) expect(getCatalogRow(c.row.id).id).toBe(c.row.id);
    // Дельта к дешёвому кандидату посчитана, честный код дороже «красивого процента»
    expect(cands[0].deltaVsCheapestKzt).toBeGreaterThanOrEqual(0);
    const sport = cands.find((c) => c.row.id === "sportswear");
    if (sport) {
      expect(sport.totalTaxKzt).toBeLessThan(cands[0].totalTaxKzt);
    }
  });

  test("gibberish description returns no candidates (asks her to pick, never invents)", () => {
    const story = getStory("hoodies")!;
    const ship = { ...storyToShipment(story), description: "xyzzy фубар 123" };
    expect(forkCandidates(ship).length).toBe(0);
  });
});

describe("monte carlo ETA", () => {
  test("P10 ≤ P50 ≤ P90, deterministic for a seed", () => {
    const a = monteCarloEta({
      baseLowDays: 7,
      baseHighDays: 11,
      slipDays: 1,
      seedKey: "cn-truck:hoodies",
    });
    const b = monteCarloEta({
      baseLowDays: 7,
      baseHighDays: 11,
      slipDays: 1,
      seedKey: "cn-truck:hoodies",
    });
    expect(a.p10Days).toBeLessThanOrEqual(a.p50Days);
    expect(a.p50Days).toBeLessThanOrEqual(a.p90Days);
    expect(a).toEqual(b); // детерминировано
  });

  test("long queue shifts P90 up materially", () => {
    const noQueue = monteCarloEta({
      baseLowDays: 0.25,
      baseHighDays: 0.25,
      slipDays: 1,
      queueHoursRange: [6, 24],
      seedKey: "uz:kaplanbek",
    });
    const bigQueue = monteCarloEta({
      baseLowDays: 0.25,
      baseHighDays: 0.25,
      slipDays: 1,
      queueHoursRange: [18, 72],
      seedKey: "uz:konysbayeva",
    });
    expect(bigQueue.p90Days).toBeGreaterThan(noQueue.p90Days);
  });
});

describe("delay curves", () => {
  test("produce reserve: 72 h queue → 36 h over limit → 6% of goods", () => {
    const r = computeDelay("produce", 259_200, 1, 72);
    expect(r.burn).toBe(true);
    expect(r.reserveKzt).toBe(Math.round(259_200 * 0.04 * 1.5));
  });

  test("produce at 24 h queue: no burn, no reserve", () => {
    const r = computeDelay("produce", 259_200, 1, 24);
    expect(r.burn).toBe(false);
    expect(r.reserveKzt).toBe(0);
  });

  test("textile reorder risk flag beyond 5 days", () => {
    expect(computeDelay("textile", 500_000, 6, 0).reorderRisk).toBe(true);
    expect(computeDelay("textile", 500_000, 5, 0).reorderRisk).toBe(false);
  });

  test("electronics multiplier: 0,08 × 1,4 = 0,112% per day", () => {
    const r = computeDelay("electronics", 1_000_000, 10, 0);
    expect(r.reserveKzt).toBe(Math.round(1_000_000 * 0.00112 * 10));
  });
});

/**
 * Монте-Карло: одно окно на всех. lowDays/highDays — это те же P10/P90,
 * что и в карточке маршрута, обещании и календаре. Никакого «голого»
 * базового транзита, которое врало «приедет в тот же день» рядом с P50 2,6 дн.
 */
import { describe, expect, test } from "bun:test";
import { monteCarloEta } from "@/engine";

describe("monte carlo: one window everywhere", () => {
  test("lowDays = P10 and highDays = P90 — the promise and the card show the same window", () => {
    const eta = monteCarloEta({
      baseLowDays: 7,
      baseHighDays: 11,
      slipDays: 1,
      seedKey: "cn-truck:hoodies",
    });
    expect(eta.lowDays).toBe(eta.p10Days);
    expect(eta.highDays).toBe(eta.p90Days);
  });

  test("UZ truck: the window includes the queue — no more «same day» next to P50 2,6", () => {
    const eta = monteCarloEta({
      baseLowDays: 6 / 24,
      baseHighDays: 6 / 24,
      slipDays: 1,
      queueHoursRange: [18, 72],
      seedKey: "uz-truck:konysbayeva:grapes",
    });
    // Дорога — четверть суток, но окно живёт очередью
    expect(eta.lowDays).toBeGreaterThan(0.5);
    expect(eta.highDays).toBeGreaterThan(2);
    expect(eta.p10Days).toBeLessThanOrEqual(eta.p50Days);
    expect(eta.p50Days).toBeLessThanOrEqual(eta.p90Days);
  });

  test("queue widens the window materially", () => {
    const calm = monteCarloEta({
      baseLowDays: 6 / 24,
      baseHighDays: 6 / 24,
      slipDays: 1,
      queueHoursRange: [6, 24],
      seedKey: "uz:kaplanbek",
    });
    const jam = monteCarloEta({
      baseLowDays: 6 / 24,
      baseHighDays: 6 / 24,
      slipDays: 1,
      queueHoursRange: [18, 72],
      seedKey: "uz:konysbayeva",
    });
    expect(jam.p90Days).toBeGreaterThan(calm.p90Days);
    expect(jam.highDays).toBeGreaterThan(calm.highDays);
  });

  test("deterministic for a seed — the same numbers on every run", () => {
    const input = {
      baseLowDays: 12,
      baseHighDays: 16,
      slipDays: 2,
      seedKey: "cn-rail:hoodies",
    } as const;
    expect(monteCarloEta({ ...input })).toEqual(monteCarloEta({ ...input }));
  });

  test("no queue, no slip: the window hugs the base transit", () => {
    const eta = monteCarloEta({
      baseLowDays: 10,
      baseHighDays: 10,
      slipDays: 0,
      seedKey: "flat",
    });
    expect(eta.p10Days).toBeCloseTo(10, 0);
    expect(eta.p90Days).toBeCloseTo(10, 0);
  });
});

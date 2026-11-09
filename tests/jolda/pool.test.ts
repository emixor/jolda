/**
 * Попутчики: священные тесты движка консолидации (чистые функции, без БД).
 * 1. Наибольшие остатки: сумма долей РОВНО равна счёту контейнера, до тенге.
 * 2. Продовольство едет только с продовольством — правило модели, не вкусовщина.
 * 3. Матч по реальному сиду: 7KQ — совместимо, X9T — класс, M3F — окно.
 * 4. Демо-переворот «Худи из Иу»: соло ж/д НЕ ПРОДАЁТСЯ → в пуле ПРОДАЁТСЯ
 *    (полка 6 657 → 5 574 ₸/шт, цена с маржой 6 968 ≤ потолок 7 100).
 * 5. Независимый пересчёт: pooledShelf = полный прогон quoteFor с её долями.
 * 6. Приватность: в публичном лице доски нет цен, потолков и стоимости товара.
 */
import { describe, expect, test } from "bun:test";
import poolsJson from "@/data/pools.json";
import {
  allocateLargestRemainder,
  fxFromAssumptions,
  getCatalogRow,
  getStory,
  matchPool,
  poolCompatible,
  poolPublicView,
  pooledFreightShares,
  quoteFor,
  readyDatesOverlap,
  soloVsPooled,
  storyToShipment,
  verdictFor,
} from "@/engine";
import type { CargoClass, PoolMemberSpec, PoolSpec } from "@/engine";

interface SeedMember {
  label: string;
  cbm: number;
  kg: number;
  cargoClass: string;
  readyDateIso: string;
  optIn: boolean;
}
interface SeedPool {
  code: string;
  origin: string;
  cityRu: string;
  routeId: string;
  readyWindowDays: number;
  demo: boolean;
  members: SeedMember[];
}

const seed = poolsJson as { capacityCbm?: number; pools: SeedPool[] };

/** Спека движка из сида — вручную, как это делает сервер (toPoolSpec). */
function specFromSeed(p: SeedPool): PoolSpec {
  const members: PoolMemberSpec[] = p.members.map((m) => ({
    label: m.label,
    cbm: m.cbm,
    kg: m.kg,
    cargoClass: m.cargoClass as CargoClass,
    readyDateIso: m.readyDateIso,
    optIn: m.optIn,
  }));
  return {
    code: p.code,
    origin: p.origin === "UZ" ? "UZ" : "CN",
    cityRu: p.cityRu,
    readyWindowDays: p.readyWindowDays,
    routeId: p.routeId === "cn-truck" ? "cn-truck" : "cn-rail",
    demo: p.demo,
    members,
  };
}

const pool7kq = specFromSeed(seed.pools.find((p) => p.code === "JOLDA-POOL-7KQ")!);
const poolM3f = specFromSeed(seed.pools.find((p) => p.code === "JOLDA-POOL-M3F")!);
const poolX9t = specFromSeed(seed.pools.find((p) => p.code === "JOLDA-POOL-X9T")!);
const ship = storyToShipment(getStory("hoodies")!);

describe("allocateLargestRemainder: сумма долей = счёт, до тенге", () => {
  test("равные доли [1,1,1] на 1000 → [334,333,333], остаток не прячется в последнего", () => {
    const out = allocateLargestRemainder(1000, [1, 1, 1]);
    expect(out).toEqual([334, 333, 333]);
    expect(out.reduce((s, x) => s + x, 0)).toBe(1000);
  });

  test("дробные м³-доли [2.1,1.6,0.8,0.9] на 99 997 → сумма ровно 99 997", () => {
    const out = allocateLargestRemainder(99_997, [2.1, 1.6, 0.8, 0.9]);
    expect(out.reduce((s, x) => s + x, 0)).toBe(99_997);
    expect(out.every((x) => x > 0)).toBe(true);
  });

  test("один участник платит всё; пустой список — пустой ответ; нулевые доли — нули", () => {
    expect(allocateLargestRemainder(12_345, [7])).toEqual([12_345]);
    expect(allocateLargestRemainder(500, [])).toEqual([]);
    expect(allocateLargestRemainder(500, [0, 0, 0])).toEqual([0, 0, 0]);
  });
});

describe("poolCompatible: продовольствие — только с продовольством", () => {
  test("матрица классов: фитосанитарный режим не торгуется", () => {
    expect(poolCompatible("produce", "textile")).toBe(false);
    expect(poolCompatible("produce", "produce")).toBe(true);
    expect(poolCompatible("textile", "home")).toBe(true);
    expect(poolCompatible("electronics", "construction")).toBe(true);
  });
});

describe("readyDatesOverlap: окно готовности", () => {
  test("в окне — да, вне окна — нет, битые даты — честный отказ", () => {
    expect(readyDatesOverlap("2026-11-11", "2026-11-14", 5)).toBe(true);
    expect(readyDatesOverlap("2026-11-11", "2026-11-14", 2)).toBe(false);
    expect(readyDatesOverlap("не-дата", "2026-11-14", 30)).toBe(false);
    expect(readyDatesOverlap("2026-11-11", "", 30)).toBe(false);
  });
});

describe("matchPool: матч по реальному сиду доски", () => {
  test("JOLDA-POOL-7KQ совместим с худи из Иу на 2026-11-11", () => {
    const m = matchPool(ship, pool7kq, "2026-11-11");
    expect(m.compatible).toBe(true);
    expect(m.poolCode).toBe("JOLDA-POOL-7KQ");
  });

  test("JOLDA-POOL-X9T не подходит: продовольствие едет отдельно (причина — класс)", () => {
    const m = matchPool(ship, poolX9t, "2026-11-11");
    expect(m.compatible).toBe(false);
    expect(m.reasonRu).toContain("класс");
  });

  test("JOLDA-POOL-M3F на 2026-11-10 не подходит: окно готовности не совпадает", () => {
    const m = matchPool(ship, poolM3f, "2026-11-10");
    expect(m.compatible).toBe(false);
    expect(m.reasonRu).toContain("окно");
  });
});

describe("soloVsPooled: демо-переворот «Худи из Иу» в пуле 7KQ", () => {
  const r = soloVsPooled(ship, pool7kq, "Айгерим")!;

  test("полка дешевеет: 6 657 → 5 574 ₸/шт, фрахт — м³-доля вместо минимума 500 кг", () => {
    expect(r).not.toBeNull();
    expect(r.deltaKzt).toBeLessThan(0);
    expect(r.pooledShelfKzt).toBeGreaterThanOrEqual(5500);
    expect(r.pooledShelfKzt).toBeLessThanOrEqual(5600);
    expect(r.memberCount).toBe(4);
    expect(r.freightShareKzt).toBeLessThan(r.freightSoloKzt);
    expect(r.sentenceRu).toContain("дешевеет");
  });

  test("ПЕРЕВОРОТ: соло НЕ ПРОДАЁТСЯ, в пуле цена с маржой 6 968 ≤ потолок 7 100 → ПРОДАЁТСЯ", () => {
    const fx = fxFromAssumptions();
    const solo = quoteFor(ship, "cn-rail", fx);
    expect(solo.verdict).toBe("NO_SELL");

    const pooledSuggested = Math.round(r.pooledShelfKzt * (1 + ship.targetMarginPct / 100));
    expect(pooledSuggested).toBe(6968);
    expect(pooledSuggested).toBeLessThanOrEqual(ship.bazaarCeiling!);
    expect(
      verdictFor(pooledSuggested, ship.bazaarCeiling, ship.targetMarginPct, false, ship.pieces)
        .verdict,
    ).toBe("SELLS");
  });

  test("НЕЗАВИСИМЫЙ ПЕРЕСЧЁТ: pooledShelf = полный прогон движка с её долями", () => {
    const fx = fxFromAssumptions();
    const recomputed = quoteFor(
      { ...ship, lastMileOverrideUsd: r.lastMileShareKzt / fx.usdKzt },
      "cn-rail",
      fx,
      { freightOverrideUsd: r.freightShareKzt / fx.usdKzt },
    );
    expect(r.pooledShelfKzt).toBe(recomputed.shelfCostPerUnit);
  });

  test("таблица долей: сумма долей = счёт контейнера, её строка совпадает с soloVsPooled", () => {
    const myClass = getCatalogRow(ship.catalogRowId).delayClass as CargoClass;
    const members = [
      ...pool7kq.members
        .filter((m) => poolCompatible(m.cargoClass, myClass))
        .map((m) => ({
          label: m.label,
          cbm: m.cbm,
          kg: m.kg,
          shipment: {
            ...ship,
            pieces: Math.max(1, Math.round(m.kg)),
            chargeableKg: m.kg,
            volumeM3: m.cbm,
          },
        })),
      { label: "Айгерим", cbm: ship.volumeM3 ?? 0.9, kg: ship.chargeableKg, shipment: ship },
    ];
    const shares = pooledFreightShares(members, "cn-rail");
    expect(shares.members.length).toBe(4);
    expect(shares.members.reduce((s, m) => s + m.freightShareKzt, 0)).toBe(shares.freightTotalKzt);
    expect(shares.members.reduce((s, m) => s + m.lastMileShareKzt, 0)).toBe(
      shares.lastMileTotalKzt,
    );
    const mine = shares.members[shares.members.length - 1];
    expect(mine.freightShareKzt).toBe(r.freightShareKzt);
    expect(mine.lastMileShareKzt).toBe(r.lastMileShareKzt);
  });
});

describe("poolPublicView: приватность по конструкции", () => {
  test("в публичном лице нет цен, потолков и стоимости товара; у участника ровно шесть полей", () => {
    const view = poolPublicView(pool7kq);
    const json = JSON.stringify(view);
    expect(json).not.toContain("price");
    expect(json).not.toContain("ceiling");
    expect(json).not.toContain("goodsValue");
    expect(view.members.length).toBe(3);
    expect(view.totalCbm).toBe(4.5);
    for (const m of view.members) {
      expect(Object.keys(m).sort()).toEqual([
        "cargoClass",
        "cbm",
        "kg",
        "label",
        "optIn",
        "readyDateIso",
      ]);
    }
  });
});

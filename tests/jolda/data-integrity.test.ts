/**
 * Целостность данных: реестр источников, правила, каталог, посты.
 * Данные — единственный источник ставок; они обязаны быть связными.
 */
import { describe, expect, test } from "bun:test";
import { SOURCES } from "@/data/sources";
import { RULES } from "@/data/rules";
import {
  CATALOG,
  CORRIDORS,
  ROUTES,
  STORIES,
  INVOICES,
  ASSUMPTIONS,
} from "@/engine";

describe("sources registry", () => {
  test("every source has id, url, date, status", () => {
    expect(SOURCES.length).toBeGreaterThanOrEqual(15);
    for (const s of SOURCES) {
      expect(s.id).toBeTruthy();
      expect(s.url).toMatch(/^https?:\/\//);
      expect(s.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(["VERIFIED_PRIMARY", "VERIFIED_SECONDARY", "UNVERIFIED", "STALE"]).toContain(s.status);
    }
  });

  test("ids are unique", () => {
    const ids = SOURCES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("CIS FTA source is honestly UNVERIFIED (grey hatched badge)", () => {
    const cis = SOURCES.find((s) => s.id === "cis-fta-uz")!;
    expect(cis.status).toBe("UNVERIFIED");
  });
});

describe("rules registry", () => {
  test("every rule points to an existing source", () => {
    for (const rule of Object.values(RULES)) {
      const src = SOURCES.find((s) => s.id === rule.sourceId);
      expect(src).toBeDefined();
    }
  });

  test("key 2026 numbers are exact", () => {
    expect(RULES.vatStandard.value).toBe(16);
    expect(RULES.vatOld.value).toBe(12);
    expect(RULES.vatPharma.value).toBe(5);
    expect(RULES.declarationFee.value).toBe(25950);
    expect(RULES.mrp2026.value).toBe(4325);
    expect(RULES.nbkBaseRate.value).toBe(16.75);
    expect(RULES.cisFtaUz.value).toBe(0);
  });
});

describe("catalog integrity", () => {
  test("12–18 rows, all with duty kind, VAT, delay class, docs, keywords", () => {
    expect(CATALOG.length).toBeGreaterThanOrEqual(12);
    expect(CATALOG.length).toBeLessThanOrEqual(18);
    for (const row of CATALOG) {
      expect(["pct", "combined", "zero-with-origin"]).toContain(row.duty.kind);
      expect(row.vatRatePct).toBeGreaterThan(0);
      expect(["textile", "home", "produce", "construction", "electronics"]).toContain(row.delayClass);
      expect(row.docs.length).toBeGreaterThan(0);
      expect(row.keywords.length).toBeGreaterThan(0);
      expect(row.illustrative).toBe(true); // весь набор честно помечен иллюстративным
    }
  });

  test("apparel shock rows carry validity windows ending 2027-09-30", () => {
    const hoodie = CATALOG.find((r) => r.id === "hoodie")!;
    expect(hoodie.duty.specificEurPerKg).toBe(2.25);
    expect(hoodie.validFrom).toBe("2026-11-01");
    expect(hoodie.validTo).toBe("2027-09-30");
  });

  test("medicine row proves VAT is not a constant", () => {
    const med = CATALOG.find((r) => r.id === "medicine")!;
    expect(med.vatRatePct).toBe(5);
    const others = CATALOG.filter((r) => r.id !== "medicine").map((r) => r.vatRatePct);
    expect(new Set(others).size).toBe(1);
    expect(others[0]).toBe(16);
  });

  test("sneakers require Танба marking (active in 2026)", () => {
    const sn = CATALOG.find((r) => r.id === "sneakers")!;
    expect(sn.docs).toContain("marking-tanba");
  });

  test("produce rows are UZ-origin with zero-with-origin duty", () => {
    for (const id of ["grapes", "cherries"]) {
      const row = CATALOG.find((r) => r.id === id)!;
      expect(row.originDefault).toBe("UZ");
      expect(row.duty.kind).toBe("zero-with-origin");
      expect(row.duty.mfnAdValoremPct).toBeGreaterThan(0);
      expect(row.docs).toContain("phytosanitary");
    }
  });
});

describe("corridor weather", () => {
  test("three key posts + dostyk terminal with dates and sources", () => {
    const ids = CORRIDORS.posts.map((p) => p.id);
    expect(ids).toContain("konysbayeva");
    expect(ids).toContain("kaplanbek");
    expect(ids).toContain("dostyk");
    expect(CORRIDORS.asOf).toBe("2026-11-09");
  });

  test("Konysbayeva is high strain 18–72h; Kaplanbek moderate 6–24h", () => {
    const k = CORRIDORS.posts.find((p) => p.id === "konysbayeva")!;
    const kb = CORRIDORS.posts.find((p) => p.id === "kaplanbek")!;
    expect(k.strain).toBe("high");
    expect(k.queueHoursRange).toEqual([18, 72]);
    expect(kb.strain).toBe("moderate");
    expect(kb.queueHoursRange).toEqual([6, 24]);
  });

  test("Zhibek Zholy is closed — never routed as a truck post", () => {
    const zz = CORRIDORS.posts.find((p) => p.id === "zhibekzholy")!;
    expect(zz.status).toBe("confirm-before-use");
    expect(zz.freight).toBe(false);
    // И ни один маршрут его не использует
    for (const r of ROUTES) {
      expect(r.borderPostId).not.toBe("zhibekzholy");
      expect(r.borderPostIds ?? []).not.toContain("zhibekzholy");
    }
  });

  test("Dostyk spread is the lottery $90–235", () => {
    const d = CORRIDORS.posts.find((p) => p.id === "dostyk")!;
    expect(d.spreadUsd).toEqual([90, 235]);
  });
});

describe("routes", () => {
  test("exactly three corridors, origins match, model confidence", () => {
    expect(ROUTES.length).toBe(3);
    expect(ROUTES.map((r) => r.id).sort()).toEqual(["cn-rail", "cn-truck", "uz-truck"]);
    expect(ROUTES.filter((r) => r.origin === "CN").length).toBe(2);
    expect(ROUTES.filter((r) => r.origin === "UZ").length).toBe(1);
  });

  test("rail terminal is a range; truck is flat; uz is queue-based", () => {
    expect(ROUTES.find((r) => r.id === "cn-rail")!.terminal.kind).toBe("range");
    expect(ROUTES.find((r) => r.id === "cn-truck")!.terminal.kind).toBe("flat");
    expect(ROUTES.find((r) => r.id === "uz-truck")!.terminal.kind).toBe("queue");
  });
});

describe("stories and invoices", () => {
  test("three stories with fixtures and teaching points", () => {
    expect(STORIES.length).toBe(3);
    expect(STORIES.find((s) => s.default)!.id).toBe("hoodies");
    for (const s of STORIES) {
      expect(s.fixture.pieces).toBeGreaterThan(0);
      expect(s.fixture.chargeableKg).toBeGreaterThan(0);
      expect(s.teaching.length).toBeGreaterThan(10);
    }
  });

  test("story A calibration: EXW 45 CNY, ceiling 7100 — дешёвый фрахт проигрывает", () => {
    const a = STORIES.find((s) => s.id === "hoodies")!;
    expect(a.fixture.unitPrice).toBe(45);
    expect(a.fixture.bazaarCeiling).toBe(7100);
  });

  test("two autopsy fixtures: messy and clean", () => {
    expect(INVOICES.invoices.length).toBe(2);
    const messy = INVOICES.invoices.find((i) => i.id === "arba-freight-112")!;
    expect(messy.text).toContain("191");
    const clean = INVOICES.invoices.find((i) => i.id === "clean-freight-113")!;
    expect(clean.text).toContain("180");
  });
});

describe("assumptions", () => {
  test("FX pins are labeled as assumptions, not market quotes", () => {
    expect(ASSUMPTIONS.fx.usdKzt).toBe(453);
    expect(ASSUMPTIONS.fx.label).toContain("допущение");
    expect(ASSUMPTIONS.brokerFeeKzt).toBe(45000);
    expect(ASSUMPTIONS.promiseValidHours).toBe(48);
  });
});

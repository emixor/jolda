/**
 * Священные тесты пошлины.
 * 1. Комбинированная ставка: CV €10 000, 1 000 кг, 15% но не менее €2,25/кг → €2 250.
 * 2. UZ + сертификат: только ПРОВЕРЕННЫЙ даёт 0; обещанный — резервный тариф.
 * 3. Просроченная и ещё не начавшаяся ставка не применяется молча.
 * 4. Предупреждение о происхождении ветвится: Китаю СТ-1 не советуем.
 */
import { describe, expect, test } from "bun:test";
import {
  computeDuty,
  fxFromAssumptions,
  getCatalogRow,
  ASSUMPTIONS,
} from "@/engine";

const fx = fxFromAssumptions();

describe("duty: sacred combined rate", () => {
  test("€10 000 CV, 1 000 kg, 15% vs €2,25/kg → €2 250", () => {
    const row = getCatalogRow("hoodie");
    const cvKzt = 10_000 * fx.eurKzt;
    const duty = computeDuty(row, "CN", "none", cvKzt, 1000, fx, "2026-11-09");
    expect(duty.dutyKzt / fx.eurKzt).toBe(2250);
    expect(duty.kind).toBe("combined");
  });

  test("light cheap knitwear is taxed on weight, not percent", () => {
    const row = getCatalogRow("hoodie");
    // Лёгкая дешёвая партия: процент маленький, килограмм доминирует
    const cvKzt = 5_000 * fx.eurKzt; // €5 000
    const duty = computeDuty(row, "CN", "none", cvKzt, 1000, fx, "2026-11-09");
    expect(duty.dutyKzt).toBe(Math.round(2.25 * 1000 * fx.eurKzt));
  });

  test("expensive heavy goods: percent can win", () => {
    const row = getCatalogRow("hoodie");
    const cvKzt = 100_000 * fx.eurKzt; // €100 000 → 15% = €15 000 > €2 250
    const duty = computeDuty(row, "CN", "none", cvKzt, 1000, fx, "2026-11-09");
    expect(duty.dutyKzt).toBe(Math.round(0.15 * cvKzt));
  });
});

describe("duty: origin certificate is evidence, not a promise (UZ)", () => {
  test("VERIFIED СТ-1 → 0 ₸ and VAT still applies (checked in landed)", () => {
    const row = getCatalogRow("grapes");
    const duty = computeDuty(row, "UZ", "verified", 300_000, 800, fx, "2026-11-09");
    expect(duty.dutyKzt).toBe(0);
    expect(duty.warnings.find((w) => w.code === "NO_ORIGIN")).toBeUndefined();
  });

  test("PROMISED certificate → conservative MFN + warning with the conditional alternative", () => {
    const row = getCatalogRow("grapes");
    const duty = computeDuty(row, "UZ", "promised", 300_000, 800, fx, "2026-11-09");
    // Консервативно: обещанный сертификат не даёт 0%
    expect(duty.dutyKzt).toBe(Math.round(300_000 * 0.05));
    const warn = duty.warnings.find((w) => w.code === "NO_ORIGIN");
    expect(warn).toBeDefined();
    expect(warn!.textRu).toContain("ОБЕЩАН");
    // ...и честная альтернатива в формуле
    expect(duty.formulaRu).toContain("было бы 0");
  });

  test("NO certificate → MFN fallback + blocking NO_ORIGIN", () => {
    const row = getCatalogRow("grapes");
    const duty = computeDuty(row, "UZ", "none", 300_000, 800, fx, "2026-11-09");
    expect(duty.dutyKzt).toBe(Math.round(300_000 * 0.05));
    const warn = duty.warnings.find((w) => w.code === "NO_ORIGIN");
    expect(warn).toBeDefined();
    expect(warn!.textRu).toContain("сертификат");
  });

  test("CN origin never gets preference — warning present", () => {
    const row = getCatalogRow("hoodie");
    const duty = computeDuty(row, "CN", "none", 684_825, 180, fx, "2026-11-09");
    expect(duty.warnings.find((w) => w.code === "NO_PREFERENCE_CHINA")).toBeDefined();
  });

  test("non-UZ origin on a zero-with-origin row: NO_ORIGIN does NOT advise getting СТ-1", () => {
    const row = getCatalogRow("grapes");
    // Китайский товар, купленный в Ташкенте: СТ-1 ему не положен
    const duty = computeDuty(row, "CN", "none", 300_000, 800, fx, "2026-11-09");
    const warn = duty.warnings.find((w) => w.code === "NO_ORIGIN");
    expect(warn).toBeDefined();
    expect(warn!.textRu).toContain("не подходит под ЗСТ");
    expect(warn!.textRu).not.toContain("Получите СТ-1");
  });
});

describe("duty: tariff is law, not constant", () => {
  test("expired specific minimum degrades to ad valorem with visible warning", () => {
    const row = getCatalogRow("hoodie");
    const future = "2027-10-01"; // после 30.09.2027
    const duty = computeDuty(row, "CN", "none", 684_825, 180, fx, future);
    expect(duty.warnings.find((w) => w.code === "TARIFF_EXPIRED")).toBeDefined();
    // Только процент: 15% от ТС, специфический минимум не применяется
    expect(duty.dutyKzt).toBe(Math.round(684_825 * 0.15));
  });

  test("rate not yet in force (before validFrom) degrades with TARIFF_NOT_YET", () => {
    const row = getCatalogRow("hoodie");
    const before = "2026-10-31"; // до 01.11.2026
    const duty = computeDuty(row, "CN", "none", 684_825, 180, fx, before);
    expect(duty.warnings.find((w) => w.code === "TARIFF_NOT_YET")).toBeDefined();
    expect(duty.dutyKzt).toBe(Math.round(684_825 * 0.15));
  });

  test("within validity window combined rate applies", () => {
    const row = getCatalogRow("hoodie");
    const duty = computeDuty(row, "CN", "none", 684_825, 180, fx, ASSUMPTIONS.asOf);
    expect(duty.warnings.find((w) => w.code === "TARIFF_EXPIRED")).toBeUndefined();
    expect(duty.warnings.find((w) => w.code === "TARIFF_NOT_YET")).toBeUndefined();
    expect(duty.dutyKzt).toBe(Math.round(2.25 * 180 * fx.eurKzt));
  });

  test("medicine row raises PHARMA_OUT_OF_SCOPE but still computes", () => {
    const row = getCatalogRow("medicine");
    const duty = computeDuty(row, "CN", "none", 100_000, 10, fx, "2026-11-09");
    expect(duty.warnings.find((w) => w.code === "PHARMA_OUT_OF_SCOPE")).toBeDefined();
    expect(duty.dutyKzt).toBe(0);
  });
});

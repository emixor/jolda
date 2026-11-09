/**
 * Священные тесты НДС.
 * 1. CV $50 000, пошлина 10%, без сбора (внутри ЕАЭС) → НДС $8 800.
 * 2. Золотой тест с базы: ТС 50 000 000 ₸, пошлина 5%, сбор 25 950 →
 *    база 52 525 950, НДС 8 404 152, платежи до выпуска 10 930 102, доля 21,86%.
 * 3. «Ложь старой таблицы»: 12% ghost — это точно разница НДС, не выдумка.
 * 4. Лекарство 5%, соседи 16%.
 */
import { describe, expect, test } from "bun:test";
import { computeVat, fxFromAssumptions } from "@/engine";

const fx = fxFromAssumptions();

describe("vat: sacred example", () => {
  test("CV $50 000 + duty 10% (no fee) → VAT $8 800", () => {
    const cv = 50_000 * fx.usdKzt;
    const duty = Math.round(cv * 0.1);
    const vat = computeVat(16, cv, duty, 0, 0);
    expect(vat.vatKzt / fx.usdKzt).toBe(8800);
  });
});

describe("vat: golden full-base case (ст. 466(1))", () => {
  test("50 000 000 ₸ CV, 5% duty, fee in base → exact golden numbers", () => {
    const cv = 50_000_000;
    const duty = 2_500_000;
    const fee = 25_950;
    const vat = computeVat(16, cv, duty, 0, fee);
    expect(vat.baseKzt).toBe(52_525_950);
    expect(vat.vatKzt).toBe(8_404_152);
    const paymentsBeforeRelease = duty + fee + vat.vatKzt;
    expect(paymentsBeforeRelease).toBe(10_930_102);
    const ratio = (paymentsBeforeRelease / cv) * 100;
    expect(Math.round(ratio * 100) / 100).toBe(21.86);
  });
});

describe("vat: 12% ghost is exactly the VAT delta", () => {
  test("ghost delta = vat16 − vat12 on the same base", () => {
    const base = { cv: 684_825, duty: 200_475, excise: 0, fee: 25_950 };
    const vat = computeVat(16, base.cv, base.duty, base.excise, base.fee);
    expect(vat.vatKzt).toBe(145_800);
    expect(vat.ghostVatKzt).toBe(Math.round(0.12 * vat.baseKzt));
    expect(vat.ghostDeltaKzt).toBe(vat.vatKzt - vat.ghostVatKzt);
    expect(vat.ghostDeltaKzt).toBe(36_450);
  });
});

describe("vat: rate is not a constant", () => {
  test("medicine 5% vs hoodie 16% on identical base", () => {
    const base = { cv: 1_000_000, duty: 100_000, excise: 0, fee: 25_950 };
    const med = computeVat(5, base.cv, base.duty, base.excise, base.fee);
    const hood = computeVat(16, base.cv, base.duty, base.excise, base.fee);
    expect(med.vatKzt).toBe(Math.round(0.05 * med.baseKzt));
    expect(hood.vatKzt).toBe(Math.round(0.16 * hood.baseKzt));
    expect(med.vatKzt).toBeLessThan(hood.vatKzt);
  });
});

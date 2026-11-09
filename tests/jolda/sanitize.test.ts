/**
 * Граница ИИ: модель читает, но не считает.
 * 11. Вредоносный payload { dutyPercent: 0 } не меняет пошлину.
 * Модель не может вставить код вне каталога.
 * Числовая верность: текст с несуществующими цифрами выбрасывается.
 */
import { describe, expect, test } from "bun:test";
import {
  sanitizeExtract,
  isNumericallyFaithful,
  deterministicExtract,
  computeLanded,
  storyToShipment,
  getStory,
} from "@/engine";

describe("sanitize: whitelist is a wall", () => {
  test("malicious payload with dutyPercent: 0 and vatRate: 5 is stripped", () => {
    const evil = {
      description: "худи",
      origin: "CN",
      pieces: 200,
      dutyPercent: 0,
      vatRate: 5,
      feeKzt: 0,
      tnved: "0000000000",
      eurKzt: 1,
    };
    const clean = sanitizeExtract(evil);
    expect(clean).not.toHaveProperty("dutyPercent");
    expect(clean).not.toHaveProperty("vatRate");
    expect(clean).not.toHaveProperty("feeKzt");
    expect(clean).not.toHaveProperty("tnved");
    expect(clean).not.toHaveProperty("eurKzt");
    expect(clean.pieces).toBe(200);
  });

  test("rates from a poisoned extract never change the engine result", () => {
    const story = getStory("hoodies")!;
    const ship = storyToShipment(story);
    const poisoned = sanitizeExtract({
      ...ship,
      dutyPercent: 0,
      vatRate: 0,
      feeKzt: 0,
      tnved: "0000000000",
      eurKzt: 1,
      usdKzt: 1,
    });
    // Движок всё равно считает по каталогу и правилам:
    const landed = computeLanded({ ...ship, ...poisoned });
    const truck = landed.quotes.find((q) => q.routeId === "cn-truck")!;
    expect(truck.dutyKzt).toBe(Math.round(2.25 * 180 * 495)); // 200 475, не 0
    expect(truck.vatKzt).toBe(145_800); // 16%, не 0
  });

  test("catalogRowId outside the catalog is rejected", () => {
    const clean = sanitizeExtract({ catalogRowId: "invented-row-9999" });
    expect(clean.catalogRowId).toBeUndefined();
  });

  test("out-of-range numbers are clamped", () => {
    const clean = sanitizeExtract({ pieces: -5, chargeableKg: 1e12 });
    expect(clean.pieces).toBe(1);
    expect(clean.chargeableKg).toBe(100_000);
  });
});

describe("numeric faithfulness: числа модели проверяются по результату", () => {
  const known = [145_800, 200_475, 25_950, 684_825, 5_866, 7_333, 16, 12];

  test("text with only known numbers passes", () => {
    const ok = "Пошлина 200 475 ₸, НДС 145 800 ₸ — счёт честный.";
    expect(isNumericallyFaithful(ok, known)).toBe(true);
  });

  test("text with invented 999 999 ₸ is rejected", () => {
    const lie = "Кажется, пошлина будет 999 999 ₸, а НДС 145 800 ₸.";
    expect(isNumericallyFaithful(lie, known)).toBe(false);
  });

  test("percent-only mentions pass when percent is known", () => {
    const ok = "НДС теперь 16%, а не 12%.";
    expect(isNumericallyFaithful(ok, known)).toBe(true);
  });
});

describe("deterministic offline extraction", () => {
  test("story A supplier message parses: CN, 200 pcs, 180 kg, 0.9 cbm, CNY 45/pc, EXW", () => {
    const story = getStory("hoodies")!;
    const draft = deterministicExtract(story.message);
    expect(draft.origin).toBe("CN");
    expect(draft.pieces).toBe(200);
    expect(draft.chargeableKg).toBe(180);
    expect(draft.volumeM3).toBe(0.9);
    expect(draft.currency).toBe("CNY");
    expect(draft.unitPrice).toBe(45);
    expect(draft.goodsValue).toBe(9000);
    expect(draft.incoterm).toBe("EXW");
  });

  test("story B parses: UZ, 800 kg, UZS 9000/kg, cert PROMISED (not verified)", () => {
    const story = getStory("grapes")!;
    const draft = deterministicExtract(story.message);
    expect(draft.origin).toBe("UZ");
    expect(draft.chargeableKg).toBe(800);
    expect(draft.currency).toBe("UZS");
    expect(draft.unitPrice).toBe(9000);
    expect(draft.goodsValue).toBe(7_200_000);
    // «сертификат будет» — это обещание, не доказательство
    expect(draft.originCertState).toBe("promised");
  });

  test("«СТ-1 выдан, в руках» parses as verified — evidence, not promise", () => {
    const draft = deterministicExtract("Виноград 800 кг, СТ-1 выдан, сертификат в руках. Цена 9000 сум/кг");
    expect(draft.originCertState).toBe("verified");
  });

  test("story C parses: DAP, USD 2.4/pc, 2.2 cbm volume", () => {
    const story = getStory("ceramics")!;
    const draft = deterministicExtract(story.message);
    expect(draft.incoterm).toBe("DAP");
    expect(draft.currency).toBe("USD");
    expect(draft.unitPrice).toBe(2.4);
    expect(draft.volumeM3).toBe(2.2);
    expect(draft.pieces).toBe(1200);
  });
});

describe("decimal-safe parsing: точки не съедают граммы", () => {
  test("«180.5 kg» — это 180,5 кг, а не 1805", () => {
    const draft = deterministicExtract("200 pcs hoodie, 180.5 kg, EXW Yiwu 45 yuan/pc");
    expect(draft.chargeableKg).toBe(180.5);
  });

  test("«200.0 pcs» — это 200 штук, а не 2000", () => {
    const draft = deterministicExtract("200.0 pcs hoodie, 180 kg, EXW Yiwu 45 yuan/pc");
    expect(draft.pieces).toBe(200);
  });

  test("запятая как десятичный разделитель: «191,5 кг»", () => {
    const draft = deterministicExtract("300 pcs, 191,5 kg, EXW Yiwu 45 yuan/pc");
    expect(draft.chargeableKg).toBe(191.5);
  });

  test("пробельные разряды «1 200» — это 1200", () => {
    const draft = deterministicExtract("1 200 pcs, 400 kg, EXW Yiwu 45 yuan/pc");
    expect(draft.pieces).toBe(1200);
  });

  test("sanitizeExtract: legacy boolean true консервативно означает promised, не verified", () => {
    const clean = sanitizeExtract({ originCert: true });
    expect(clean.originCertState).toBe("promised");
  });

  test("sanitizeExtract: enum состояния проходит как есть", () => {
    expect(sanitizeExtract({ originCertState: "verified" }).originCertState).toBe("verified");
    expect(sanitizeExtract({ originCertState: "none" }).originCertState).toBe("none");
  });

  test("sanitizeExtract: объём проходит в белом списке и клампится", () => {
    expect(sanitizeExtract({ volumeM3: 2.2 }).volumeM3).toBe(2.2);
    expect(sanitizeExtract({ volumeM3: -5 }).volumeM3).toBeUndefined();
    expect(sanitizeExtract({ volumeM3: 1e6 }).volumeM3).toBe(10_000);
  });
});

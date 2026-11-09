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
  collectNumbers,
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

describe("parser regression: слова-ловушки из ревью", () => {
  test("«женские сумки» из Китая — это CN, а не «сум» как валюта Узбекистана", () => {
    const draft = deterministicExtract("Китай, женские сумки 500 шт, 200 кг, 45 юаней/шт");
    expect(draft.origin).toBe("CN");
    expect(draft.pieces).toBe(500);
    expect(draft.chargeableKg).toBe(200);
    expect(draft.currency).toBe("CNY");
    expect(draft.unitPrice).toBe(45);
  });

  test("«9000 сум/кг» — это всё ещё Узбекистан (граница, а не подстрока)", () => {
    const draft = deterministicExtract("Виноград ташкентский, 800 кг, цена 9000 сум/кг");
    expect(draft.origin).toBe("UZ");
  });

  test("«Артикул 2024, 300 pcs» — штук 300, а не 2024,3", () => {
    const draft = deterministicExtract("Артикул 2024, 300 pcs, 12.5 kg");
    expect(draft.pieces).toBe(300);
    expect(draft.chargeableKg).toBe(12.5);
  });

  test("«из Иу» распознаётся как Китай (а не только Yiwu латиницей)", () => {
    const draft = deterministicExtract("худи из Иу, 200 шт, 180 кг");
    expect(draft.origin).toBe("CN");
  });
});

describe("numeric faithfulness: ставки и деньги — любой размер", () => {
  const known = [145_800, 200_475, 25_950, 684_825, 5_866, 7_333, 16, 12];

  test("«пошлина 10%, НДС 5%» — подмена ставки, отклоняется", () => {
    expect(isNumericallyFaithful("Пошлина будет 10%, а НДС 5%.", known)).toBe(false);
  });

  test("выдуманная ставка 20% отклоняется, даже если число маленькое", () => {
    expect(isNumericallyFaithful("Ставка пошлины 20% на ваш товар.", [16, 15])).toBe(false);
  });

  test("выдуманные $99 за терминал отклоняются", () => {
    expect(isNumericallyFaithful("Терминал будет $99 за партию.", [235, 90])).toBe(false);
  });

  test("выдуманный мелкий сбор «500 ₸» отклоняется", () => {
    expect(isNumericallyFaithful("Сбор составит 500 ₸.", [25_950, 45_000])).toBe(false);
  });

  test("честное «€2,25/кг» проходит, когда 2,25 есть в расчёте", () => {
    expect(isNumericallyFaithful("Минимум €2,25 за килограмм.", [2.25, 15])).toBe(true);
  });

  test("честные «9000 сум» проходят, когда цена в расчёте", () => {
    expect(isNumericallyFaithful("Цена была 9000 сум за килограмм.", [9000, 7_200_000])).toBe(true);
  });

  test("«итог» и «сумки» — не валютные слова: ложных срабатываний нет", () => {
    expect(
      isNumericallyFaithful(
        "Итог расчёта: партия живая, 3 маршрута, 48 часов на решение. Сумки продавались 5 дней.",
        [3, 48],
      ),
    ).toBe(true);
  });

  test("collectNumbers: «2,25 €/кг» даёт 2,25, а не 225", () => {
    expect(collectNumbers("Ставка 2,25 €/кг, полка 5 866 ₸, НДС 16%")).toEqual([2.25, 5866, 16]);
  });
});

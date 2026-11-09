/**
 * Обещание: честность снапшота и клиентского лица.
 * - FX в записи = ЭФФЕКТИВНЫЙ курс расчёта (включая «что-если»), не дефолт.
 * - Дата заморозки — реальное «сейчас» (фиксация — только в тестах).
 * - Включено/не включено — из фактического расчёта: DAP Алматы ≠ «до Шымкента».
 * - Клиентское лицо для ссылки — белый список: ни полки, ни маржи, ни курсов.
 * - 48 часов — из константы допущений, не из захардкоженной строки.
 */
import { describe, expect, test } from "bun:test";
import {
  buildPromise,
  promiseClientText,
  promiseClientView,
  promiseOwnerText,
  computeLanded,
  storyToShipment,
  getStory,
  ASSUMPTIONS,
  makePublicId,
} from "@/engine";

function promiseFor(storyId: string, routeId?: string, overrides?: Parameters<typeof computeLanded>[1]) {
  const story = getStory(storyId)!;
  const shipment = storyToShipment(story);
  const landed = computeLanded(shipment, overrides);
  const rid = routeId ?? landed.winnerRouteId!;
  return buildPromise({ shipment, landed, routeId: rid });
}

describe("promise: honest snapshot", () => {
  test("freezes the EFFECTIVE fx, not the default: «что-если» 500 попадает в запись", () => {
    const p = promiseFor("hoodies", "cn-truck", { fx: { usdKzt: 500 } });
    expect(p.fx.usdKzt).toBe(500);
    // Дефолтный курс — другой: снапшот не врёт о расчёте
    expect(p.fx.usdKzt).not.toBe(ASSUMPTIONS.fx.usdKzt);
  });

  test("freezes the effective queue override, not the post default", () => {
    const story = getStory("grapes")!;
    const shipment = { ...storyToShipment(story), uzPostId: "kaplanbek" as const };
    const landed = computeLanded(shipment, { queueHoursHighOverride: 30 });
    const p = buildPromise({ shipment, landed, routeId: "uz-truck" });
    expect(p.queueAssumptionHours).toBe(30);
  });

  test("creation timestamp defaults to real «now», not the fixture asOf", () => {
    const p = promiseFor("hoodies"); // createdAtIso не передан
    const delta = Math.abs(Date.now() - new Date(p.createdAtIso).getTime());
    expect(delta).toBeLessThan(60_000); // минута терпимости на тест
    // asOf фикстуры — 9 ноября 2026: это НЕ дата заморозки по умолчанию
    expect(p.createdAtIso).not.toContain(`${ASSUMPTIONS.asOf}T10:00:00`);
  });

  test("validity window comes from the assumptions constant", () => {
    const p = promiseFor("hoodies");
    const validMs = new Date(p.validUntilIso).getTime() - new Date(p.createdAtIso).getTime();
    expect(validMs).toBe(ASSUMPTIONS.promiseValidHours * 3600 * 1000);
    expect(ASSUMPTIONS.promiseValidHours).toBe(48);
  });

  test("client text uses the constant, not a hardcoded «48 часов» string", () => {
    const p = promiseFor("hoodies");
    const text = promiseClientText(p, p.catalogRow.nameRu);
    expect(text).toContain(`Обещание действительно ${ASSUMPTIONS.promiseValidHours} часов`);
  });

  test("waterfall lines are frozen inside the promise for the autopsy", () => {
    const p = promiseFor("hoodies"); // победитель — авто
    expect(p.routeId).toBe("cn-truck");
    expect(p.freightKzt).toBe(138_618);
    expect(p.terminalKzt).toBe(31_710);
    expect(p.brokerKzt).toBe(45_000);
    expect(p.lastMileKzt).toBe(18_120);
    expect(p.customsValueKzt).toBe(684_825);
    expect(p.dutyKzt).toBe(200_475);
    expect(p.vatKzt).toBe(145_800);
  });
});

describe("promise: inclusions follow the actual deal, not a template", () => {
  test("EXW story A: «доставка до Шымкента» включена (её фрахт)", () => {
    const p = promiseFor("hoodies");
    expect(p.includedRu).toContain("доставка до Шымкента");
  });

  test("DAP Almaty does NOT silently become «delivery to Shymkent included»", () => {
    const p = promiseFor("ceramics", "cn-truck");
    expect(p.includedRu).not.toContain("доставка до Шымкента");
    expect(p.includedRu.some((s) => s.includes("Алматы") && s.includes("DAP"))).toBe(true);
    expect(p.includedRu.some((s) => s.includes("Шымкент"))).toBe(true); // последняя миля — отдельной строкой
    // И клиентский текст показывает обе части пути
    const text = promiseClientText(p, p.catalogRow.nameRu);
    expect(text).toContain("Алматы");
    expect(text).toContain("Шымкент");
  });

  test("client text carries the P10–P90 convention in plain language", () => {
    const p = promiseFor("hoodies");
    const text = promiseClientText(p, p.catalogRow.nameRu);
    expect(text).toContain("P10–P90");
    expect(text).toContain("не гарантия");
  });
});

describe("promise: client view is a whitelist (no owner economics)", () => {
  test("the shared view exposes exactly the client-facing fields", () => {
    const p = promiseFor("hoodies");
    const view = promiseClientView(p, p.catalogRow.nameRu);
    const keys = Object.keys(view).sort();
    expect(keys).toEqual([
      "arrivalHighDays",
      "arrivalLowDays",
      "clientPrice",
      "createdAtIso",
      "excludedRu",
      "fingerprint",
      "includedRu",
      "pieces",
      "publicId",
      "unitKind",
      "unitLabelRu",
      "unitNameRu",
      "validUntilIso",
      "version",
    ]);
  });

  test("the view carries no cost, margin, fx, route or supplier data", () => {
    const p = promiseFor("hoodies");
    const view = promiseClientView(p, p.catalogRow.nameRu);
    const json = JSON.stringify(view);
    expect(json).not.toContain("shelf");
    expect(json).not.toContain("margin");
    expect(json).not.toContain("usdKzt");
    expect(json).not.toContain("routeId");
    expect(json).not.toContain("goodsValue");
    expect(json).not.toContain(String(p.shelfCostPerUnit));
  });

  test("client text hides cost and margin; owner face shows them", () => {
    const p = promiseFor("hoodies");
    const client = promiseClientText(p, p.catalogRow.nameRu);
    const owner = promiseOwnerText(p, p.catalogRow.nameRu);
    expect(client).not.toContain(p.shelfCostPerUnit.toLocaleString("ru-RU"));
    expect(owner).toContain("Себестоимость полки");
    expect(owner).toContain("маржа");
  });
});

describe("promise: public id", () => {
  test("crypto-random id matches the J-XXXXXX format", () => {
    for (let i = 0; i < 20; i++) {
      expect(makePublicId()).toMatch(/^J-[A-HJ-NP-Z2-9]{6}$/);
    }
  });

  test("version chain: v2 carries parent and a different fingerprint", () => {
    const story = getStory("hoodies")!;
    const shipment = storyToShipment(story);
    const landed = computeLanded(shipment);
    const p1 = buildPromise({ shipment, landed, routeId: "cn-truck", version: 1 });
    const p2 = buildPromise({
      shipment,
      landed,
      routeId: "cn-truck",
      version: 2,
      parentPublicId: p1.publicId,
      clientPrice: 6_900,
    });
    expect(p2.parentPublicId).toBe(p1.publicId);
    expect(p2.fingerprint).not.toBe(p1.fingerprint);
  });
});

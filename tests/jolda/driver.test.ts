/**
 * Карта водителя: маршрут, пост, бумаги — и ни одной цены.
 * Водителю — дорога, экономику видит только владелец.
 */
import { describe, expect, test } from "bun:test";
import {
  driverHandoff,
  computePreflight,
  computeLanded,
  storyToShipment,
  getStory,
} from "@/engine";

describe("driver: карта водителя", () => {
  const ship = storyToShipment(getStory("hoodies")!);
  const landed = computeLanded(ship);
  const winner = landed.quotes.find((q) => q.isWinner) ?? landed.quotes[0];
  const preflight = computePreflight(ship);
  const handoff = driverHandoff(
    ship,
    { routeId: winner.routeId, postId: winner.postId ?? null },
    preflight,
  );

  test("текст содержит маршрут и груз", () => {
    expect(handoff.textRu).toContain("КАРТА РЕЙСА");
    expect(handoff.textRu).toContain("Маршрут:");
    expect(handoff.textRu).toContain("Груз:");
    expect(handoff.textRu).toContain("кг");
  });

  test("ни одной цены: ни ₸, ни $, ни числа-цены — водителю не экономика", () => {
    expect(handoff.textRu).not.toContain("₸");
    expect(handoff.textRu).not.toContain("$");
    // Полка обещания не должна вписаться в карту даже случайно
    expect(handoff.textRu).not.toContain(String(winner.shelfCostPerUnit));
    expect(handoff.textRu).toContain("в этой карте нет ни одной цены");
  });

  test("пост и очередь-наблюдение на месте, с честной оговоркой", () => {
    expect(handoff.postName).not.toBe("—");
    if (handoff.queueHours) {
      expect(handoff.textRu).toContain("план очереди");
      expect(handoff.textRu).toContain("наблюдение, не обещание");
    }
  });

  test("блокирующие бумаги перечислены списком", () => {
    expect(handoff.docCount).toBe(preflight.blockingCount);
    expect(handoff.docCount).toBeGreaterThan(0);
    for (const d of preflight.items.filter((i) => i.severity === "blocking")) {
      expect(handoff.textRu).toContain(d.labelRu);
    }
    expect(handoff.textRu).toContain("Бумаги в кабине");
  });

  test("инкотерм и место поставки видны", () => {
    expect(handoff.textRu).toContain(`Инкотерм: ${ship.incoterm}`);
  });

  test("записали по ж/д — карта по ж/д, с постом этого маршрута", () => {
    const rail = driverHandoff(ship, { routeId: "cn-rail", postId: null }, preflight);
    expect(rail.postName).not.toBe("—");
    expect(rail.textRu).toContain("ж/д");
  });
});

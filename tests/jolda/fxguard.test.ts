/**
 * FX-страховка: парсер НБК (защищённый), полоса дрейфа ±2%,
 * влияние на полку — полный пересчёт движком, не пропорция.
 */
import { describe, expect, test } from "bun:test";
import {
  parseNbkUsdRate,
  fxDriftGuard,
  fxShelfImpact,
  FX_BAND_PCT,
  FX_FALLBACK_USD_KZT,
  buildPromise,
  computeLanded,
  storyToShipment,
  getStory,
  fxFromAssumptions,
  type FxLive,
} from "@/engine";

const nbkLive = (rate: number): FxLive => ({
  usdKzt: rate,
  source: "nbk",
  fetchedAtIso: "2026-11-06T09:00:00.000Z",
  noteRu: "тестовая лента",
});

describe("fxguard: защищённый парсер НБК", () => {
  test("rate-тег с точкой читается", () => {
    const xml = `<?xml version="1.0"?><rss><channel><item><title>USD/KZT</title><link>x</link><description>текст</description><pubDate>Fri</pubDate><nb:rate>461.40</nb:rate></item></channel></rss>`;
    expect(parseNbkUsdRate(xml)).toBe(461.4);
  });

  test("запятая в description читается, тег важнее", () => {
    const xml = `<rss><channel><item><title>USD</title><description>Курс доллара США: 461,64 на сегодня</description><pubDate>Fri</pubDate><nx:rate>461.64</nx:rate></item></channel></rss>`;
    expect(parseNbkUsdRate(xml)).toBe(461.64);
  });

  test("AUD не матчится как USD — граница слова", () => {
    const xml = `<rss><channel><item><title>AUD</title><description>305.64</description><pubDate>Fri</pubDate></item></channel></rss>`;
    expect(parseNbkUsdRate(xml)).toBeNull();
  });

  test("число вне правдоподобной вилки — честный null, не бред", () => {
    const xml = `<rss><channel><item><title>USD</title><description>1.05</description><nb:rate>1.05</nb:rate></item></channel></rss>`;
    expect(parseNbkUsdRate(xml)).toBeNull();
  });

  test("USD-айтем без внятного числа — null", () => {
    const xml = `<rss><channel><item><title>USD</title><description>без чисел</description></item></channel></rss>`;
    expect(parseNbkUsdRate(xml)).toBeNull();
  });

  test("пустой и мусорный XML — null без исключений", () => {
    expect(parseNbkUsdRate("")).toBeNull();
    expect(parseNbkUsdRate("не xml вообще")).toBeNull();
  });
});

describe("fxguard: полоса дрейфа ±2%", () => {
  test("внутри полосы: +1,8% — обещание в силе", () => {
    const g = fxDriftGuard(453, nbkLive(461.14));
    expect(g.band).toBe("within");
    expect(g.badgeRu).toBe("КУРС В ПОЛОСЕ");
    expect(g.driftPct).toBeGreaterThan(1.7);
    expect(g.driftPct).toBeLessThan(1.9);
    expect(g.sentenceRu).toContain("Внутри");
  });

  test("ровно на границе ±2,0% — ещё в силе, не умирает на ровном месте", () => {
    const g = fxDriftGuard(500, nbkLive(510));
    expect(g.band).toBe("within");
  });

  test("вне полосы: +3,1% — перевыпустить v2, не переписывать", () => {
    const g = fxDriftGuard(453, nbkLive(467));
    expect(g.band).toBe("outside");
    expect(g.badgeRu).toBe("КУРС ВНЕ ПОЛОСЫ");
    expect(g.sentenceRu).toContain("v2");
  });

  test("тенге крепнет: −2,5% тоже вне полосы — полоса симметрична", () => {
    const g = fxDriftGuard(453, nbkLive(441.7));
    expect(g.band).toBe("outside");
    expect(g.driftPct).toBeLessThan(-2.4);
  });

  test("фолбэк не притворяется биржей", () => {
    const fb: FxLive = {
      usdKzt: FX_FALLBACK_USD_KZT,
      source: "fallback",
      fetchedAtIso: "2026-11-06T09:00:00.000Z",
      noteRu: "НБК не отвечает",
    };
    const g = fxDriftGuard(453, fb);
    expect(g.driftPct).toBe(0);
    expect(g.band).toBe("within");
    expect(g.sentenceRu).toContain("НБК молчит");
  });
});

describe("fxguard: влияние на полку — полный пересчёт", () => {
  const ship = storyToShipment(getStory("hoodies")!);
  const landed = computeLanded(ship);
  const winner = landed.quotes.find((q) => q.isWinner) ?? landed.quotes[0];
  const record = buildPromise({ shipment: ship, landed: landed, routeId: winner.routeId });

  test("полка дорожает при росте курса, но не пропорцией: декларация в ₸ стоит", () => {
    const impact = fxShelfImpact(record, 467); // +3,1% к 453
    expect(impact).not.toBeNull();
    expect(impact!.shelfLivePerUnit).toBeGreaterThan(record.shelfCostPerUnit);
    expect(impact!.diffPerUnit).toBeGreaterThan(0);
    // Пропорция была бы: shelf × 467/453. Полная цена содержит тенговые строки,
    // поэтому пересчёт ниже пропорции — это честно, а не «примерно».
    const proportional = record.shelfCostPerUnit * (467 / 453);
    expect(impact!.shelfLivePerUnit).toBeLessThan(proportional);
    expect(impact!.sentenceRu).toContain("Полка");
  });

  test("при неизменном курсе — ноль, не шум", () => {
    const impact = fxShelfImpact(record, record.fx.usdKzt);
    expect(impact).not.toBeNull();
    expect(Math.abs(impact!.diffPerUnit)).toBeLessThan(1); // ₸-округления
  });

  test("tenge крепнет — полка дешевеет, и это видно", () => {
    const impact = fxShelfImpact(record, 435); // −4% к 453
    expect(impact).not.toBeNull();
    expect(impact!.shelfLivePerUnit).toBeLessThan(record.shelfCostPerUnit);
    expect(impact!.diffPerUnit).toBeLessThan(0);
  });

  test("пересчёт берёт замороженный маршрут, не сегодняшний победитель", () => {
    // Записали обещание по ж/д — страховка пересчитывает по ж/д даже если
    // сегодня победил бы авто.
    const railRecord = buildPromise({ shipment: ship, landed: landed, routeId: "cn-rail" });
    const impact = fxShelfImpact(railRecord, 467);
    expect(impact).not.toBeNull();
    expect(impact!.shelfLivePerUnit).toBeGreaterThan(0);
  });
});

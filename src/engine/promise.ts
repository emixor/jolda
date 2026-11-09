/**
 * Обещание клиенту: замороженная цитата. FX, тариф, код, маршрут, очередь,
 * цена, что включено — всё застывает на 48 часов. Отпечаток (checksum)
 * защищает от тихих правок. Обещание неизменяемо: правка = новая версия.
 */
import { ASSUMPTIONS, getCatalogRow, getPost, getRoute } from "./data";
import { fingerprint } from "./money";
import type { LandedResult, PromiseRecord, Shipment } from "./types";

export function makePublicId(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `J-${out}`;
}

export interface PromiseInput {
  shipment: Shipment;
  landed: LandedResult;
  routeId: string;
  clientPrice?: number;
  version?: number;
  parentPublicId?: string;
  createdAtIso?: string;
}

const UNIT_LABEL_RU: Record<string, string> = {
  piece: "шт",
  kg: "кг",
};

export function buildPromise(input: PromiseInput): PromiseRecord {
  const { shipment, landed, routeId } = input;
  const quote = landed.quotes.find((q) => q.routeId === routeId);
  if (!quote) throw new Error(`no quote for route ${routeId}`);
  const row = getCatalogRow(shipment.catalogRowId);
  const route = getRoute(routeId as "cn-rail" | "cn-truck" | "uz-truck");
  const post = quote.postId ? getPost(quote.postId) : undefined;

  const createdAtIso = input.createdAtIso ?? `${ASSUMPTIONS.asOf}T10:00:00Z`;
  const validUntil = new Date(
    new Date(createdAtIso).getTime() + ASSUMPTIONS.promiseValidHours * 3600 * 1000,
  ).toISOString();

  const clientPrice =
    input.clientPrice ??
    (shipment.bazaarCeiling != null && quote.suggestedPrice > shipment.bazaarCeiling
      ? shipment.bazaarCeiling
      : quote.suggestedPrice);

  const unitLabel = UNIT_LABEL_RU[row.unitKind] ?? "шт";

  const includedRu = [
    "доставка до Шымкента",
    "пошлина",
    "НДС",
    "таможенные документы",
    "работа брокера",
  ];
  const excludedRu = ["вывоз со склада после приёмки"];
  if (row.delayClass === "produce") {
    excludedRu.push("гарантия свежести при очереди больше 48 часов — она не пережидается");
  }

  const record: PromiseRecord = {
    id: `${routeId}-${fingerprint(JSON.stringify(shipment) + routeId).slice(0, 6)}`,
    publicId: makePublicId(),
    version: input.version ?? 1,
    parentPublicId: input.parentPublicId,
    createdAtIso,
    validUntilIso: validUntil,
    fingerprint: "",
    routeId: routeId as PromiseRecord["routeId"],
    postId: quote.postId ?? null,
    shipment,
    catalogRow: { id: row.id, nameRu: row.nameRu, tnved: row.tnved, unitKind: row.unitKind },
    fx: {
      usdKzt: ASSUMPTIONS.fx.usdKzt,
      eurKzt: ASSUMPTIONS.fx.eurKzt,
      cnyKzt: ASSUMPTIONS.fx.cnyKzt,
      uzsKzt: ASSUMPTIONS.fx.uzsKzt,
    },
    tariffVersion: ASSUMPTIONS.tariffVersion,
    weatherAsOf: ASSUMPTIONS.asOf,
    queueAssumptionHours: post?.queueHoursRange?.[1] ?? null,
    shelfCostPerUnit: quote.shelfCostPerUnit,
    suggestedPrice: quote.suggestedPrice,
    clientPrice,
    arrivalLowDays: quote.eta.lowDays,
    arrivalHighDays: quote.eta.highDays,
    includedRu,
    excludedRu,
    unitLabelRu: unitLabel,
    totalKzt: quote.totalKzt,
  };

  // Отпечаток: контрольная сумма всех существенных полей. Не криптография —
  // защита от «тихо поправили цифру в сохранённом обещании».
  record.fingerprint = fingerprint(
    JSON.stringify({
      s: record.shipment,
      r: record.routeId,
      p: record.postId,
      fx: record.fx,
      shelf: record.shelfCostPerUnit,
      price: record.clientPrice,
      v: record.version,
    }),
  );
  return record;
}

/** Текст для WhatsApp — лицо клиента. Без себестоимости и маржи. */
export function promiseClientText(p: PromiseRecord, unitNameRu: string): string {
  const arrival = formatArrival(p.arrivalLowDays, p.arrivalHighDays);
  return [
    `${unitNameRu}, ${p.shipment.pieces} ${p.catalogRow.unitKind === "kg" ? "кг" : "шт"}.`,
    `Приедут ${arrival}.`,
    `Цена для вас: ${p.clientPrice.toLocaleString("ru-RU")} ₸/${p.unitLabelRu}.`,
    `В цену включено: ${p.includedRu.join(", ")}.`,
    `Не включено: ${p.excludedRu[0]}.`,
    `Обещание действительно 48 часов — до ${formatValidUntil(p.validUntilIso)}.`,
  ].join("\n");
}

/** Лицо для неё: себестоимость и маржа. Не отправлять клиенту случайно. */
export function promiseOwnerText(p: PromiseRecord, unitNameRu: string): string {
  const marginPct =
    p.clientPrice > 0 ? ((p.clientPrice - p.shelfCostPerUnit) / p.clientPrice) * 100 : 0;
  const routeName = getRoute(p.routeId).nameRu;
  const postName = p.postId ? getPost(p.postId)?.name : null;
  return [
    `Себестоимость полки: ${p.shelfCostPerUnit.toLocaleString("ru-RU")} ₸/${p.unitLabelRu}.`,
    `Цена клиенту: ${p.clientPrice.toLocaleString("ru-RU")} ₸ — маржа ${marginPct.toFixed(1).replace(".", ",")}%.`,
    `Маршрут: ${routeName}${postName ? `, пост ${postName}` : ""}.`,
    `Курс-допущение: USD ${p.fx.usdKzt}, EUR ${p.fx.eurKzt}, CNY ${p.fx.cnyKzt}.`,
    `Очередь в расчёте: до ${p.queueAssumptionHours ?? 0} ч (сводка на ${p.weatherAsOf}).`,
    `Отпечаток: ${p.fingerprint}.`,
  ].join("\n");
}

export function formatArrival(lowDays: number, highDays: number): string {
  // Расчётная дата от «сегодня» (asOf) — детерминированно для демо.
  const base = new Date(`${ASSUMPTIONS.asOf}T10:00:00Z`);
  const lo = new Date(base.getTime() + lowDays * 86400000);
  const hi = new Date(base.getTime() + highDays * 86400000);
  const fmt = (d: Date) =>
    d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" });
  return lowDays === highDays ? fmt(lo) : `${fmt(lo)} — ${fmt(hi)}`;
}

export function formatValidUntil(iso: string): string {
  return new Date(iso).toLocaleString("ru-RU", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
}

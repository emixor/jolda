/**
 * Обещание клиенту: замороженная цитата. FX, тариф, код, маршрут, очередь,
 * цена, что включено — всё застывает на 48 часов. Отпечаток (checksum)
 * защищает от тихих правок. Обещание неизменяемо: правка = новая версия.
 *
 * Честность снапшота: в запись падают ЭФФЕКТИВНЫЕ допущения расчёта
 * (включая «что-если»-курс и очередь) и все строки водопада — вскрытие
 * сравнивает счёт с тем, что реально было обещано, а не с дефолтом.
 * Дата заморозки — реальное время клика (фиксированное asOf только в тестах).
 */
import { ASSUMPTIONS, getCatalogRow, getPost, getRoute } from "./data";
import { fingerprint } from "./money";
import type {
  LandedResult,
  PromiseClientView,
  PromiseRecord,
  Shipment,
} from "./types";

const PUBLIC_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Криптостойкий ID: перебор чужих обещаний по 6 символам не вариант. */
export function makePublicId(): string {
  let bytes: Uint32Array;
  const g = globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } };
  if (typeof g.crypto?.getRandomValues === "function") {
    bytes = new Uint32Array(6);
    g.crypto.getRandomValues(bytes);
  } else {
    // Фолбэк для сред без WebCrypto (тесты): Math.random
    bytes = Uint32Array.from({ length: 6 }, () => Math.floor(Math.random() * 2 ** 32));
  }
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += PUBLIC_ALPHABET[bytes[i] % PUBLIC_ALPHABET.length];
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
  /** Время заморозки. Не передано — реальное «сейчас» (фиксация для тестов — здесь). */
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

  const createdAtIso = input.createdAtIso ?? new Date().toISOString();
  const validUntil = new Date(
    new Date(createdAtIso).getTime() + ASSUMPTIONS.promiseValidHours * 3600 * 1000,
  ).toISOString();

  const clientPrice =
    input.clientPrice ??
    (shipment.bazaarCeiling != null && quote.suggestedPrice > shipment.bazaarCeiling
      ? shipment.bazaarCeiling
      : quote.suggestedPrice);

  const unitLabel = UNIT_LABEL_RU[row.unitKind] ?? "шт";

  // Что включено — из фактического расчёта, а не из шаблона. DAP Алматы
  // не превращается молча в «доставку до Шымкента».
  const includedRu: string[] = [];
  if (shipment.incoterm === "DAP") {
    const place = shipment.dapPlace?.trim() || "места поставки";
    includedRu.push(`доставка до ${place} (DAP — в цене поставщика)`);
    includedRu.push(`перевозка ${place} → Шымкент`);
  } else {
    includedRu.push("доставка до Шымкента");
  }
  includedRu.push("пошлина", "НДС", "таможенные документы", "работа брокера");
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
    fx: { ...landed.fxUsed },
    tariffVersion: ASSUMPTIONS.tariffVersion,
    weatherAsOf: ASSUMPTIONS.asOf,
    queueAssumptionHours: quote.queueHoursHigh > 0 ? quote.queueHoursHigh : null,
    shelfCostPerUnit: quote.shelfCostPerUnit,
    suggestedPrice: quote.suggestedPrice,
    clientPrice,
    arrivalLowDays: quote.eta.lowDays,
    arrivalHighDays: quote.eta.highDays,
    includedRu,
    excludedRu,
    unitLabelRu: unitLabel,
    totalKzt: quote.totalKzt,
    freightKzt: quote.freightKzt,
    freightToBorderKzt: quote.freightToBorderKzt,
    insuranceKzt: quote.insuranceKzt,
    dutyKzt: quote.dutyKzt,
    vatKzt: quote.vatKzt,
    feeKzt: quote.feeKzt,
    terminalKzt: quote.terminalKzt,
    queueIdleKzt: quote.queueIdleKzt,
    brokerKzt: quote.brokerKzt,
    lastMileKzt: quote.lastMileKzt,
    customsValueKzt: quote.customsValueKzt,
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
  const arrival = formatArrival(p.arrivalLowDays, p.arrivalHighDays, p.createdAtIso);
  return [
    `${unitNameRu}, ${p.shipment.pieces} ${p.catalogRow.unitKind === "kg" ? "кг" : "шт"}.`,
    `Приедут ${arrival} — прогнозное окно P10–P90, не гарантия.`,
    `Цена для вас: ${p.clientPrice.toLocaleString("ru-RU")} ₸/${p.unitLabelRu}.`,
    `В цену включено: ${p.includedRu.join(", ")}.`,
    `Не включено: ${p.excludedRu[0]}.`,
    `Обещание действительно ${ASSUMPTIONS.promiseValidHours} часов — до ${formatValidUntil(p.validUntilIso)}.`,
  ].join("\n");
}

/** Клиентское лицо для расшаренной ссылки: белый список полей, ноль экономики владельца. */
export function promiseClientView(p: PromiseRecord, unitNameRu: string): PromiseClientView {
  return {
    publicId: p.publicId,
    version: p.version,
    unitNameRu,
    pieces: p.shipment.pieces,
    unitKind: p.catalogRow.unitKind,
    clientPrice: p.clientPrice,
    unitLabelRu: p.unitLabelRu,
    arrivalLowDays: p.arrivalLowDays,
    arrivalHighDays: p.arrivalHighDays,
    includedRu: p.includedRu,
    excludedRu: p.excludedRu,
    createdAtIso: p.createdAtIso,
    validUntilIso: p.validUntilIso,
    fingerprint: p.fingerprint,
  };
}

/** Лицо для неё: себестоимость и маржа. Не отправлять клиенту случайно. */
export function promiseOwnerText(p: PromiseRecord, unitNameRu: string): string {
  const marginPct =
    p.clientPrice > 0 ? ((p.clientPrice - p.shelfCostPerUnit) / p.clientPrice) * 100 : 0;
  const routeName = getRoute(p.routeId).nameRu;
  const postName = p.postId ? getPost(p.postId)?.name : null;
  const queueNote =
    p.queueAssumptionHours != null
      ? `Очередь в расчёте: до ${p.queueAssumptionHours} ч (сводка на ${p.weatherAsOf}).`
      : "Очередь на маршруте не моделируется — это маршрут без поста-бутылочного горлышка.";
  return [
    `${unitNameRu} — обещание ${p.publicId}.`,
    `Себестоимость полки: ${p.shelfCostPerUnit.toLocaleString("ru-RU")} ₸/${p.unitLabelRu}.`,
    `Цена клиенту: ${p.clientPrice.toLocaleString("ru-RU")} ₸ — маржа ${marginPct.toFixed(1).replace(".", ",")}%.`,
    `Маршрут: ${routeName}${postName ? `, пост ${postName}` : ""}.`,
    `Курс-допущение (заморожен): USD ${p.fx.usdKzt}, EUR ${p.fx.eurKzt}, CNY ${p.fx.cnyKzt}.`,
    queueNote,
    `Окно прибытия P10–P90: ${p.arrivalLowDays}–${p.arrivalHighDays} дн.`,
    `Отпечаток: ${p.fingerprint}.`,
  ].join("\n");
}

export function formatArrival(lowDays: number, highDays: number, fromIso?: string): string {
  // Точка отсчёта — дата заморозки обещания (реальное «сейчас»), в тестах — asOf.
  const base = new Date(fromIso ?? `${ASSUMPTIONS.asOf}T10:00:00Z`);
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

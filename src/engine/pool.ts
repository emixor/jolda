/**
 * Попутчики: «каrpool для контейнеров».
 *
 * Маленькая партия платит минимум ж/д (500 кг оплачиваемого веса) и всю
 * последнюю милю Достык→Шымкент. Три маленьких партии в одном контейнере
 * делят и то, и другое — по м³-доле, методом наибольших остатков, чтобы
 * сумма долей была РОВНО равна счёту контейнера (без «остатка на кого-то»).
 *
 * Приватность: доска знает про участников только м³, кг, класс груза и окно
 * готовности. Ни цен, ни потолков, ни имён — до тех пор, пока оба не сказали «да».
 * Совместимость: продовольствие едет только с продовольствием — это правило
 * модели, а не вкусовщина (фитосанитарный режим и температура).
 */
import { fxFromAssumptions, getRoute, getCatalogRow } from "./data";
import { quoteFor, type LandedOverrides } from "./landed";
import { roundKzt } from "./money";
import type { Shipment } from "./types";

export type CargoClass = "produce" | "textile" | "home" | "electronics" | "construction";

export interface PoolMemberSpec {
  /** Анонимная метка для доски: «Импортёр B». */
  label: string;
  cbm: number;
  kg: number;
  cargoClass: CargoClass;
  /** Дата готовности партии к отправке, ISO. */
  readyDateIso: string;
  optIn: boolean;
}

export interface PoolSpec {
  code: string;
  origin: "CN" | "UZ";
  cityRu: string;
  /** Окно готовности пула (дни), ± от даты партии. */
  readyWindowDays: number;
  routeId: "cn-rail" | "cn-truck";
  demo: boolean;
  members: PoolMemberSpec[];
}

/** Совместимость классов: продовольствие — только с продовольством. */
export function poolCompatible(a: CargoClass, b: CargoClass): boolean {
  if (a === "produce" || b === "produce") return a === b;
  return true;
}

/** Даты готовности в одном окне (± windowDays дней). */
export function readyDatesOverlap(a: string, b: string, windowDays: number): boolean {
  const da = new Date(`${a}T00:00:00Z`).getTime();
  const db = new Date(`${b}T00:00:00Z`).getTime();
  if (!Number.isFinite(da) || !Number.isFinite(db)) return false;
  return Math.abs(da - db) <= windowDays * 86400000;
}

export interface PoolMatch {
  poolCode: string;
  compatible: boolean;
  reasonRu: string;
}

/** Подходит ли партия пулу: происхождение + окно + совместимость классов. */
export function matchPool(shipment: Shipment, pool: PoolSpec, readyDateIso: string): PoolMatch {
  if (pool.origin !== shipment.origin) {
    return { poolCode: pool.code, compatible: false, reasonRu: "другое происхождение" };
  }
  const myClass = getCatalogRow(shipment.catalogRowId).delayClass as CargoClass;
  const incompatible = pool.members.some((m) => !poolCompatible(m.cargoClass, myClass));
  if (incompatible) {
    return {
      poolCode: pool.code,
      compatible: false,
      reasonRu: "класс груза несовместим (продовольствие едет отдельно)",
    };
  }
  const outsideWindow = pool.members.some((m) => !readyDatesOverlap(m.readyDateIso, readyDateIso, pool.readyWindowDays));
  if (outsideWindow) {
    return { poolCode: pool.code, compatible: false, reasonRu: "окно готовности не совпадает" };
  }
  return { poolCode: pool.code, compatible: true, reasonRu: "происхождение, окно и класс совместимы" };
}

/**
 * Метод наибольших остатков: делит totalKzt между долями так, что сумма
 * частей РОВНО равна totalKzt в целых тенге. «Остаток» не прячется в
 * последнего участника — он распределяется по убыванию дробной части.
 */
export function allocateLargestRemainder(
  totalKzt: number,
  shares: number[],
): number[] {
  const sum = shares.reduce((s, x) => s + x, 0);
  if (sum <= 0 || shares.length === 0) return shares.map(() => 0);
  const exact = shares.map((s) => (totalKzt * s) / sum);
  const floors = exact.map((x) => Math.floor(x));
  let remainder = Math.round(totalKzt) - floors.reduce((s, x) => s + x, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  const out = [...floors];
  for (const { i } of order) {
    if (remainder <= 0) break;
    out[i] += 1;
    remainder -= 1;
  }
  return out;
}

export interface PooledShareResult {
  /** Маршрут пула. */
  routeId: "cn-rail" | "cn-truck";
  /** Участники с их долями. */
  members: Array<{
    label: string;
    cbm: number;
    freightShareKzt: number;
    lastMileShareKzt: number;
    shelfKzt: number;
  }>;
  /** Сумма фрахт-долей = фрахт контейнера, ₸ (проверка точности). */
  freightTotalKzt: number;
  lastMileTotalKzt: number;
}

/**
 * Доли пула: считаем СБОРНЫЙ груз (сумма кг и м³, тариф консолидации от
 * 1000 кг), затем делим фрахт и последнюю милю по м³-долям наибольшими
 * остатками. Терминал остаётся персональным: обработка консигнации —
 * на каждую партию, контейнерная доля — по своим м³ (это уже честно).
 * Пошлина/НДС/сбор — персональные по определению (каждый — свой декларант).
 */
export function pooledFreightShares(
  members: Array<{ label: string; cbm: number; kg: number; shipment: Shipment }>,
  routeId: "cn-rail" | "cn-truck",
  overrides?: LandedOverrides,
): PooledShareResult {
  const route = getRoute(routeId);
  const fx = { ...fxFromAssumptions(), ...(overrides?.fx ?? {}) };
  const totalCbm = members.reduce((s, m) => s + m.cbm, 0);
  const totalKg = members.reduce((s, m) => s + m.kg, 0);
  const volumetric = Math.max(totalKg, totalCbm * 200);

  // Тариф консолидации: от 1000 кг оплачиваемого веса — pooled-ставка модели.
  let freightUsd: number;
  if (routeId === "cn-rail") {
    const perKg =
      volumetric >= 1000 && route.freight.pooledUsdPerKgOver1000 != null
        ? route.freight.pooledUsdPerKgOver1000
        : route.freight.usdPerKg ?? 1.15;
    const chargeable = Math.max(volumetric, route.freight.minChargeableKg ?? 0);
    freightUsd = perKg * chargeable;
  } else {
    freightUsd = Math.max(
      (route.freight.usdPerKg ?? 1.7) * volumetric,
      route.freight.minChargeUsd ?? 120,
    );
  }
  const freightTotalKzt = roundKzt(freightUsd * fx.usdKzt);
  const lastMileTotalKzt = roundKzt(route.lastMileUsd * fx.usdKzt);

  const cbmShares = members.map((m) => m.cbm);
  const freightAlloc = allocateLargestRemainder(freightTotalKzt, cbmShares);
  const lastMileAlloc = allocateLargestRemainder(lastMileTotalKzt, cbmShares);

  return {
    routeId,
    members: members.map((m, i) => ({ label: m.label, cbm: m.cbm, freightShareKzt: freightAlloc[i], lastMileShareKzt: lastMileAlloc[i], shelfKzt: 0 })),
    freightTotalKzt,
    lastMileTotalKzt,
  };
}

export interface SoloVsPooled {
  routeId: "cn-rail" | "cn-truck";
  /** Полка партии в одиночку (стандартный движок). */
  soloShelfKzt: number;
  /** Полка партии в пуле (её доли вместо одиночных строк). */
  pooledShelfKzt: number;
  deltaKzt: number;
  /** Сколько участников в пуле (включая её). */
  memberCount: number;
  /** Детали долей для карточки. */
  freightSoloKzt: number;
  freightShareKzt: number;
  lastMileSoloKzt: number;
  lastMileShareKzt: number;
  sentenceRu: string;
}

/**
 * Соло против пула для ЕЁ партии: стандартный расчёт движка против расчёта,
 * где фрахт и последняя миля — её м³-доли пула (freightOverrideUsd — движок
 * честно пересчитывает ТС, пошлину и НДС от новой цифры фрахта), остальное —
 * её персональные строки (пошлина по её весу, сбор и брокер — свой декларант).
 */
export function soloVsPooled(
  shipment: Shipment,
  pool: PoolSpec,
  myLabel: string,
  overrides?: LandedOverrides,
): SoloVsPooled | null {
  const routeId = pool.routeId;
  const route = getRoute(routeId);
  if (route.origin !== shipment.origin) return null;
  const fx = { ...fxFromAssumptions(), ...(overrides?.fx ?? {}) };

  const solo = quoteFor(shipment, routeId, fx, overrides);
  const myCbm =
    shipment.volumeM3 != null && shipment.volumeM3 > 0
      ? shipment.volumeM3
      : shipment.chargeableKg / 200; // объём неизвестен — оценка по объёмному весу
  const myClass = getCatalogRow(shipment.catalogRowId).delayClass as CargoClass;

  // Пул = демо-участники + она. Совместимость уже проверена матчем.
  const poolMembers = pool.members
    .filter((m) => poolCompatible(m.cargoClass, myClass))
    .map((m) => ({ label: m.label, cbm: m.cbm, kg: m.kg, shipment: pseudoShipment(m, routeId, shipment) }));
  const all = [
    ...poolMembers,
    { label: myLabel, cbm: myCbm, kg: shipment.chargeableKg, shipment },
  ];

  const shares = pooledFreightShares(all, routeId, overrides);
  const myIdx = all.length - 1;
  const myFreightShare = shares.members[myIdx].freightShareKzt;
  const myLastMileShare = shares.members[myIdx].lastMileShareKzt;

  // Пуленная партия: её доли вместо тарифных строк — полным прогоном движка
  // (ТС, пошлина и НДС пересчитываются от доли фрахта, не от тарифа соло).
  const pooled = quoteFor(
    { ...shipment, lastMileOverrideUsd: myLastMileShare / fx.usdKzt },
    routeId,
    fx,
    {
      ...(overrides ?? {}),
      freightOverrideUsd: myFreightShare / fx.usdKzt,
      asOf: overrides?.asOf,
    },
  );

  const units = solo.units || 1;
  const soloShelf = solo.shelfCostPerUnit;
  const pooledShelf = pooled.shelfCostPerUnit;
  const delta = roundKzt(pooledShelf - soloShelf);

  return {
    routeId,
    soloShelfKzt: soloShelf,
    pooledShelfKzt: pooledShelf,
    deltaKzt: delta,
    memberCount: all.length,
    freightSoloKzt: solo.freightKzt,
    freightShareKzt: myFreightShare,
    lastMileSoloKzt: solo.lastMileKzt,
    lastMileShareKzt: myLastMileShare,
    sentenceRu:
      delta < 0
        ? `Вместе с ${all.length - 1} попутчик(ами) партия дешевеет на ${Math.abs(delta).toLocaleString("ru-RU")} ₸/ед: фрахт ${solo.freightKzt.toLocaleString("ru-RU")} → ${myFreightShare.toLocaleString("ru-RU")} ₸ (м³-доля), последняя миля ${solo.lastMileKzt.toLocaleString("ru-RU")} → ${myLastMileShare.toLocaleString("ru-RU")} ₸. Пошлина и НДС пересчитаны от доли фрахта.`
        : `Пул на этом маршруте не экономит: доля ${myFreightShare.toLocaleString("ru-RU")} ₸ против соло ${solo.freightKzt.toLocaleString("ru-RU")} ₸.`,
  };
}

/** Псевдо-партия демо-участника: для расчёта долей нужны только кг и м³. */
function pseudoShipment(m: { cbm: number; kg: number }, routeId: "cn-rail" | "cn-truck", base: Shipment): Shipment {
  return {
    ...base,
    pieces: Math.max(1, Math.round(m.kg)),
    chargeableKg: m.kg,
    volumeM3: m.cbm,
    description: `${m.cbm} м³, ${m.kg} кг`,
  };
}

/** Публичное лицо доски: БЕЗ цен, потолков и личных данных. */
export interface PoolPublicMemberView {
  label: string;
  cbm: number;
  kg: number;
  cargoClass: CargoClass;
  readyDateIso: string;
  optIn: boolean;
}

export interface PoolPublicView {
  code: string;
  origin: "CN" | "UZ";
  cityRu: string;
  routeId: "cn-rail" | "cn-truck";
  readyWindowDays: number;
  totalCbm: number;
  capacityCbm: number;
  demo: boolean;
  members: PoolPublicMemberView[];
}

export function poolPublicView(pool: PoolSpec, capacityCbm = 68): PoolPublicView {
  return {
    code: pool.code,
    origin: pool.origin,
    cityRu: pool.cityRu,
    routeId: pool.routeId,
    readyWindowDays: pool.readyWindowDays,
    totalCbm: round2(pool.members.reduce((s, m) => s + m.cbm, 0)),
    capacityCbm,
    demo: pool.demo,
    members: pool.members.map((m) => ({
      label: m.label,
      cbm: m.cbm,
      kg: m.kg,
      cargoClass: m.cargoClass,
      readyDateIso: m.readyDateIso,
      optIn: m.optIn,
    })),
  };
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

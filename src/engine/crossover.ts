/**
 * Кроссовер объёма: при каком размере партии ж/д выигрывает у авто по полке.
 * Старая модель («весь контейнер Достыка на партию 0,9 м³») прятала этот
 * вопрос; честная м³-доля терминала делает ответ видимым: у ж/д высокий
 * минимум (500 кг оплачиваемого веса + обработка консигнации), у авто —
 * дорогой килограмм. Где-то между ними партия «переламывается».
 *
 * Свип гоняет ТОТ ЖЕ движок (quoteFor без Монте-Карло ETA — полке окно
 * не нужно), поэтому точка кроссовера совпадает с computeLanded построчно.
 */
import { fxFromAssumptions, getCatalogRow } from "./data";
import { quoteFor, type LandedOverrides } from "./landed";
import type { RouteId, Shipment } from "./types";

export interface CrossoverPoint {
  units: number;
  railShelfKzt: number;
  truckShelfKzt: number;
}

export interface CrossoverResult {
  /** Точки для графика: обе полки по размеру партии. */
  series: CrossoverPoint[];
  /** Первая точка свипа, где ж/д дешевле авто по полке. */
  firstRailWinUnits: number | null;
  /** Точный порог (бинарный поиск между целыми единицами). */
  exactFlipUnits: number | null;
  /** Партия пользователя. */
  userUnits: number;
  userRailShelfKzt: number;
  userTruckShelfKzt: number;
  sentenceRu: string;
}

function scaleShipment(shipment: Shipment, n: number): Shipment {
  const base = shipment.pieces > 0 ? n / shipment.pieces : 1;
  return {
    ...shipment,
    pieces: n,
    chargeableKg: Math.round(shipment.chargeableKg * base * 100) / 100,
    volumeM3:
      shipment.volumeM3 != null && shipment.volumeM3 > 0
        ? Math.round(shipment.volumeM3 * base * 100) / 100
        : shipment.volumeM3,
    goodsValue: Math.round(shipment.goodsValue * base * 100) / 100,
  };
}

/** Главная функция: партия → серии полок + порог «ж/д оживает». CN only. */
export function crossoverSweep(
  shipment: Shipment,
  overrides?: LandedOverrides,
  opts?: { points?: number; maxUnits?: number },
): CrossoverResult | null {
  const row = getCatalogRow(shipment.catalogRowId);
  if (shipment.origin !== "CN" || shipment.pieces <= 0) return null;

  const points = opts?.points ?? 42;
  const maxUnits = Math.max(
    opts?.maxUnits ?? Math.max(Math.ceil(shipment.pieces * 3), 400),
    shipment.pieces,
  );
  const minUnits = Math.max(1, Math.round(shipment.pieces * 0.1));
  const fx = { ...fxFromAssumptions(), ...(overrides?.fx ?? {}) };

  const shelves = (n: number): CrossoverPoint | null => {
    const scaled = scaleShipment(shipment, n);
    const rail = quoteFor(scaled, "cn-rail", fx, overrides, { skipEta: true });
    const truck = quoteFor(scaled, "cn-truck", fx, overrides, { skipEta: true });
    if (!rail.applicable || !truck.applicable) return null;
    return { units: n, railShelfKzt: rail.shelfCostPerUnit, truckShelfKzt: truck.shelfCostPerUnit };
  };

  // Логарифмическая сетка — видно и минимум, и хвост контейнера.
  const series: CrossoverPoint[] = [];
  const ratio = Math.pow(maxUnits / minUnits, 1 / (points - 1));
  for (let i = 0; i < points; i++) {
    const n = Math.round(minUnits * Math.pow(ratio, i));
    if (n < 1) continue;
    if (series.length > 0 && n <= series[series.length - 1].units) continue;
    const p = shelves(n);
    if (p) series.push(p);
  }
  // Партия пользователя — всегда в серии, даже если за пределами сетки.
  const userPoint = shelves(shipment.pieces);
  if (userPoint && !series.some((s) => s.units === shipment.pieces)) {
    series.push(userPoint);
    series.sort((a, b) => a.units - b.units);
  }

  const railWins = (p: CrossoverPoint) => p.railShelfKzt < p.truckShelfKzt;
  const firstIdx = series.findIndex(railWins);
  const firstRailWinUnits = firstIdx >= 0 ? series[firstIdx].units : null;

  // Точный порог: бинарный поиск по целым единицам между соседними точками.
  let exactFlipUnits: number | null = null;
  if (firstIdx > 0) {
    let lo = series[firstIdx - 1].units; // тут авто ещё выигрывает
    let hi = series[firstIdx].units; // тут ж/д уже выигрывает
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      const p = shelves(mid);
      if (!p) break;
      if (railWins(p)) hi = mid;
      else lo = mid;
    }
    exactFlipUnits = hi;
  } else if (firstIdx === 0) {
    exactFlipUnits = series[0].units;
  }

  const unitWord = row.unitKind === "kg" ? "кг" : "шт";
  const sentenceRu =
    exactFlipUnits == null
      ? `На всей вилке до ${maxUnits.toLocaleString("ru-RU")} ${unitWord} авто дешевле по полке: минимум ж/д не окупается.`
      : shipment.pieces >= exactFlipUnits
        ? `Ж/д уже выигрывает: с ${exactFlipUnits.toLocaleString("ru-RU")} ${unitWord} полка железной дороги ниже автомобильной.`
        : `Ж/д оживает с ${exactFlipUnits.toLocaleString("ru-RU")} ${unitWord}: у вашей партии (${shipment.pieces.toLocaleString("ru-RU")} ${unitWord}) ещё платит минимум ж/д. Удвойте партию — или найдите попутчиков.`;

  return {
    series,
    firstRailWinUnits,
    exactFlipUnits,
    userUnits: shipment.pieces,
    userRailShelfKzt: userPoint?.railShelfKzt ?? 0,
    userTruckShelfKzt: userPoint?.truckShelfKzt ?? 0,
    sentenceRu,
  };
}

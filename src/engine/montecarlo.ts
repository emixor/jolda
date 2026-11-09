/**
 * Монте-Карло сроков (P10/P50/P90). Детерминированный: сид зерно из
 * routeId + storyId, PRNG mulberry32. Не «предсказание ИИ» — арифметика
 * по нашим же допущениям, честно подписана «модель».
 */
import type { EtaWindow } from "./types";

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Детерминированный PRNG по строковому ключу — для полосы цены и прочих
 *  массовых прогонов. Один и тот же ключ → одна и та же последовательность. */
export function makePrng(seedKey: string): () => number {
  return mulberry32(hashSeed(seedKey));
}

/** Нормальное распределение (Box–Muller) на базе равномерного PRNG. */
export function normalFrom(rnd: () => number, mean: number, sigma: number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rnd();
  while (v === 0) v = rnd();
  return mean + sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Треугольное распределение: min, mode, max. */
function triangular(rnd: () => number, min: number, mode: number, max: number): number {
  const u = rnd();
  const fc = (mode - min) / (max - min);
  if (u < fc) return min + Math.sqrt(u * (max - min) * (mode - min));
  return max - Math.sqrt((1 - u) * (max - min) * (max - mode));
}

export interface EtaInput {
  baseLowDays: number;
  baseHighDays: number;
  slipDays: number;
  queueHoursRange?: [number, number] | null;
  runs?: number;
  seedKey: string;
}

/**
 * Модель прибытия: базовый транзит (треугольное по [low, high]),
 * + срыв срока (треугольное 0..slip), + очередь в часах, если коридор
 * живёт очередью (UZ). Возвращаем P10/P50/P90 в днях.
 *
 * lowDays/highDays — это ТО ЖЕ окно P10–P90 (с очередью и срывом), а не «голый»
 * базовый транзит. Обещание клиенту, календарь кошелька и карточка маршрута
 * живут на одном и том же окне — расхождений между ними нет.
 */
export function monteCarloEta(input: EtaInput): EtaWindow {
  const runs = input.runs ?? 4000;
  const rnd = mulberry32(hashSeed(input.seedKey));
  const [qLow, qHigh] = input.queueHoursRange ?? [0, 0];
  const qMode = (qLow + qHigh) / 2;
  const baseMode = (input.baseLowDays + input.baseHighDays) / 2;

  const samples: number[] = new Array(runs);
  for (let i = 0; i < runs; i++) {
    const base = triangular(rnd, input.baseLowDays, baseMode, input.baseHighDays);
    const slip = triangular(rnd, 0, input.slipDays * 0.4, input.slipDays);
    const queueDays =
      qHigh > 0 ? triangular(rnd, qLow, qMode, qHigh) / 24 : 0;
    samples[i] = base + slip + queueDays;
  }
  samples.sort((a, b) => a - b);

  const at = (p: number) => samples[Math.min(runs - 1, Math.max(0, Math.floor(p * runs)))];
  const p10 = Math.round(at(0.1) * 10) / 10;
  const p50 = Math.round(at(0.5) * 10) / 10;
  const p90 = Math.round(at(0.9) * 10) / 10;
  return {
    p10Days: p10,
    p50Days: p50,
    p90Days: p90,
    lowDays: p10,
    highDays: p90,
  };
}

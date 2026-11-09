/**
 * Стоимость опоздания, в тенге, по классу груза.
 * Кривые — резерв риска в полке, а не спрятанная добавка во фрахт.
 * Продовольствие: 4% стоимости товара за день после 36-го часа очереди;
 * при верхней границе очереди > 48 часов — вердикт СГОРИТ.
 */
import type { DelayClass, Verdict } from "./types";
import { roundKzt } from "./money";

export const DELAY_CURVES: Record<DelayClass, { pctPerDay: number; noteRu: string }> = {
  textile: {
    pctPerDay: 0.08,
    noteRu: "0,08% стоимости товара в день (замороженный капитал)",
  },
  home: { pctPerDay: 0.06, noteRu: "0,06% в день" },
  construction: { pctPerDay: 0.04, noteRu: "0,04% в день, сроку не враг" },
  produce: {
    pctPerDay: 4,
    noteRu: "4% в день после 36-го часа очереди — виноград не ждёт",
  },
  electronics: {
    pctPerDay: 0.112,
    noteRu: "0,08% × 1,4 — электронику досматривают, календарь двигается",
  },
};

export interface DelayResult {
  reserveKzt: number;
  burn: boolean;
  reorderRisk: boolean;
  formulaRu: string;
}

/**
 * @param queueHighHours верхняя граница очереди на выбранном посту (0, если не применимо)
 * @param extraDays дни за пределами обещанного верхнего срока маршрута (модель)
 */
export function computeDelay(
  delayClass: DelayClass,
  goodsValueKzt: number,
  extraDays: number,
  queueHighHours: number,
): DelayResult {
  const curve = DELAY_CURVES[delayClass];
  const warnings: string[] = [];
  let reserve = 0;
  let burn = false;

  if (delayClass === "produce") {
    const hoursOver36 = Math.max(0, queueHighHours - 36);
    const days = hoursOver36 / 24;
    reserve = roundKzt((goodsValueKzt * curve.pctPerDay) / 100 * days);
    if (queueHighHours > 48) {
      burn = true;
    }
    if (reserve > 0 || burn) {
      warnings.push(
        `Порча: ${hoursOver36} ч сверх 36-часового лимита ≈ ${days.toFixed(1)} дн × ${curve.pctPerDay}% = ${reserve} ₸${burn ? ". Верхняя граница очереди больше 48 часов — груз сгорит" : ""}`,
      );
    }
  } else {
    reserve = roundKzt((goodsValueKzt * curve.pctPerDay) / 100 * Math.max(0, extraDays));
    if (extraDays > 0) {
      warnings.push(
        `Резерв срока: ${extraDays} дн × ${curve.pctPerDay}% стоимости товара = ${reserve} ₸`,
      );
    }
  }

  const reorderRisk = delayClass === "textile" && extraDays > 5;

  return {
    reserveKzt: reserve,
    burn,
    reorderRisk,
    formulaRu:
      warnings.join("; ") ||
      "Резерв срока: 0 ₸ — в пределах обещанного окна ничего не сгорает",
  };
}

/** Вердикт по сгоранию — переопределяет всё остальное. */
export function burnVerdict(): Verdict {
  return "BURN";
}

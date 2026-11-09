/**
 * Решение, а не только оценка: переводит расчёт в действие для импортёра.
 * Что делать (брать/торговаться/ждать/отказать) и что перевернёт решение —
 * пороги считаются бинарным поиском по САМОМУ движку, не по формуле-копии.
 * Чистые функции: никаких хардкоженных порогов, всё выводится из партии.
 */
import { fxFromAssumptions } from "./data";
import { computeLanded, type LandedOverrides } from "./landed";
import type { Shipment, Verdict } from "./types";

export type DecisionAction = "BUY" | "RENEGOTIATE" | "WAIT" | "NO_DEAL";

export interface DecisionThresholds {
  action: DecisionAction;
  verdict: Verdict;
  headlineRu: string;
  reasonsRu: string[];
  /** Максимальная цена поставщика (за единицу, в валюте товара), при которой победитель ещё жив. */
  maxExwUnitPrice: number | null;
  /** Курс USD/₸, выше которого победитель умирает. */
  breakevenUsdKzt: number | null;
  /** Терминал Достыка ($ на партию), не выше которого ж/д выигрывает по полке. CN only. */
  railTerminalFlipUsd: number | null;
  /** Верхняя граница очереди (ч), выше которой UZ-пост умирает/сгорает. UZ only. */
  queueFlipHours: number | null;
  /** Запас по потолку: сколько ещё цена с маржой может расти, %. */
  ceilingHeadroomPct: number | null;
}

const ALIVE: Verdict[] = ["SELLS", "TIGHT"];

function isAlive(shipment: Shipment, overrides?: LandedOverrides): boolean {
  const landed = computeLanded(shipment, overrides);
  const winner = landed.quotes.find((q) => q.isWinner);
  return winner != null && ALIVE.includes(winner.verdict);
}

/**
 * Бинарный поиск максимального v из [lo, hi], при котором полка ещё жива.
 * null — если жива вся вилка (порога нет) или не жива ничего (вопрос не в этом).
 */
function searchThreshold(
  lo: number,
  hi: number,
  aliveAt: (v: number) => boolean,
  iterations = 26,
): number | null {
  const loAlive = aliveAt(lo);
  const hiAlive = aliveAt(hi);
  if (loAlive && hiAlive) return null;
  if (!loAlive && !hiAlive) return null;
  let a = lo;
  let b = hi;
  for (let i = 0; i < iterations; i++) {
    const mid = (a + b) / 2;
    if (aliveAt(mid)) a = mid;
    else b = mid;
  }
  return Math.round(a * 100) / 100;
}

/** Главная функция: партия → решение + пороги чувствительности. */
export function decisionThresholds(
  shipment: Shipment,
  overrides?: LandedOverrides,
): DecisionThresholds {
  const landed = computeLanded(shipment, overrides);
  const winner = landed.quotes.find((q) => q.isWinner) ?? null;
  const verdict: Verdict = winner?.verdict ?? "NO_SELL";
  const reasonsRu: string[] = [];
  if (winner) reasonsRu.push(winner.verdictReasonRu);

  // --- максимум цены поставщика (в валюте товара, за единицу)
  const unitsForPrice =
    shipment.currency === "UZS" ? shipment.chargeableKg : shipment.pieces;
  const currentUnit =
    shipment.unitPrice ?? (unitsForPrice > 0 ? shipment.goodsValue / unitsForPrice : 0);
  const withUnitPrice = (v: number): Shipment => ({
    ...shipment,
    unitPrice: v,
    goodsValue: Math.round(v * (unitsForPrice || 1) * 100) / 100,
  });
  const maxExw =
    unitsForPrice > 0 && currentUnit > 0
      ? searchThreshold(
          Math.max(0.01, currentUnit * 0.3),
          currentUnit * 2,
          (v) => isAlive(withUnitPrice(v), overrides),
        )
      : null;

  // --- курс USD/₸, при котором умирает победитель
  const baseFx = overrides?.fx?.usdKzt ?? fxFromAssumptions().usdKzt;
  const fxAt = (v: number): LandedOverrides => ({
    ...(overrides ?? {}),
    fx: { ...(overrides?.fx ?? {}), usdKzt: v },
  });
  const breakevenUsd = searchThreshold(
    Math.max(200, Math.round(baseFx * 0.6)),
    Math.round(baseFx * 1.6),
    (v) => isAlive(shipment, fxAt(v)),
  );

  // --- терминал Достыка, не выше которого ж/д выигрывает (CN only)
  let railTerminalFlipUsd: number | null = null;
  if (shipment.origin === "CN" && landed.quotes.some((q) => q.routeId === "cn-rail")) {
    const terminalAt = (v: number): LandedOverrides => ({
      ...(overrides ?? {}),
      railTerminalUsd: v,
    });
    const railWinsAt = (v: number) => {
      const l = computeLanded(shipment, terminalAt(v));
      const rail = l.quotes.find((q) => q.routeId === "cn-rail");
      const best = l.quotes.find((q) => q.isWinner);
      return (
        rail != null && best != null && best.routeId === "cn-rail" && ALIVE.includes(rail.verdict)
      );
    };
    railTerminalFlipUsd = searchThreshold(40, 260, railWinsAt, 20);
  }

  // --- очередь, при которой UZ-пост умирает (UZ only)
  let queueFlipHours: number | null = null;
  if (shipment.origin === "UZ") {
    const queueAt = (v: number): LandedOverrides => ({
      ...(overrides ?? {}),
      queueHoursHighOverride: v,
    });
    const aliveAtQueue = (v: number) => isAlive(shipment, queueAt(v));
    if (aliveAtQueue(6)) {
      queueFlipHours = searchThreshold(6, 96, aliveAtQueue);
    } else {
      queueFlipHours = 6; // уже не живёт ни при какой разумной очереди
    }
  }

  // --- запас по потолку
  let ceilingHeadroomPct: number | null = null;
  if (winner && shipment.bazaarCeiling != null && shipment.bazaarCeiling > 0) {
    ceilingHeadroomPct =
      Math.round(
        ((shipment.bazaarCeiling - winner.suggestedPrice) / shipment.bazaarCeiling) * 1000,
      ) / 10;
  }

  // --- действие
  let action: DecisionAction;
  let headlineRu: string;
  const canTrade = maxExw != null && maxExw < currentUnit;
  switch (verdict) {
    case "SELLS":
      action = "BUY";
      headlineRu = "Берите: полка живая, окно прибытия — в обещании.";
      break;
    case "TIGHT":
      action = "RENEGOTIATE";
      headlineRu = canTrade
        ? `Впритык. Торг за цену поставщика: запас есть до ${maxExw!.toLocaleString("ru-RU")} за единицу.`
        : "Впритык. Торг за цену, потолок или маржу — дышать нечем.";
      break;
    case "BURN":
      action = "WAIT";
      headlineRu =
        "Сейчас груз сгорит на посту. Меняйте пост или дату — и предупредите клиента заранее.";
      break;
    default:
      action = canTrade ? "RENEGOTIATE" : "NO_DEAL";
      headlineRu = canTrade
        ? `Не сходится. Вернуть в жизнь может цена поставщика до ${maxExw!.toLocaleString("ru-RU")} за единицу — или честное «нет» клиенту.`
        : "Не сходится. Скажите клиенту честное «нет» — или поменяйте вводные.";
      break;
  }

  if (shipment.origin === "UZ" && queueFlipHours != null && queueFlipHours <= 48) {
    reasonsRu.push(
      `Верхняя граница очереди выше ${queueFlipHours} ч убивает эту партию — следите за постом.`,
    );
  }

  return {
    action,
    verdict,
    headlineRu,
    reasonsRu,
    maxExwUnitPrice: maxExw,
    breakevenUsdKzt: breakevenUsd,
    railTerminalFlipUsd,
    queueFlipHours,
    ceilingHeadroomPct,
  };
}

/** Метка действия для UI (и для тестов): короткое слово на русском. */
export const ACTION_LABEL_RU: Record<DecisionAction, string> = {
  BUY: "БРАТЬ",
  RENEGOTIATE: "ТОРГ",
  WAIT: "ЖДАТЬ",
  NO_DEAL: "ОТКАЗ",
};

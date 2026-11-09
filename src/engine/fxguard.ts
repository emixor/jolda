/**
 * FX-страховка: живой курс НБК против замороженного в обещании.
 *
 * Правила честности:
 *  — НБК недоступен → честный фолбэк на допущение 453 с ярлыком, не молча;
 *  — парсер НБК защищённый: несколько шаблонов, вилка правдоподобия 300–600,
 *    что-то странное → null → фолбэк;
 *  — полоса ±2%: внутри — обещание в силе; снаружи — перевыпустить v2,
 *    а не «как-нибудь потом посчитать заново»;
 *  — влияние на полку — полный пересчёт quoteFor с живым курсом,
 *    не пропорция «на глаз». Декларация в ₸ не зависит от курса — и это видно.
 */
import type { FxRates, PromiseRecord, RouteId } from "./types";
import { quoteFor } from "./landed";
import { ASSUMPTIONS, fxFromAssumptions } from "./data";

export const NBK_RSS_URL = "https://www.nationalbank.kz/rss/rates_all.xml";

/** Фолбэк — то же допущение, что и в расчёте по умолчанию. Не биржа. */
export const FX_FALLBACK_USD_KZT: number = ASSUMPTIONS.fx.usdKzt;

/** Правдоподобная вилка USD/KZT за последние годы: всё вне — парсер ошибся. */
const PLAUSIBLE_MIN = 300;
const PLAUSIBLE_MAX = 600;

/** Полоса обещания по умолчанию: ±2% от замороженного курса. */
export const FX_BAND_PCT = 2;

export type FxSource = "nbk" | "fallback";

export interface FxLive {
  usdKzt: number;
  source: FxSource;
  fetchedAtIso: string;
  /** Честная приписка откуда число. */
  noteRu: string;
}

/**
 * Парсинг RSS НБК. Защищённый: ищем item с заголовком USD, внутри —
 * число из rate-тега (nb:/nx:/rate:) или description. Запятая или точка —
 * оба формата легальны. Вне вилки 300–600 или без USD → null.
 */
export function parseNbkUsdRate(xml: string): number | null {
  if (!xml) return null;
  const items = xml.split(/<item[\s>]/i).slice(1);
  for (const raw of items) {
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(raw)?.[1] ?? "";
    // Точное слово USD — AUD не должен матчиться.
    if (!/(^|[^A-Z])USD(\/KZT)?([^A-Z]|$)/i.test(title.trim())) continue;

    const candidates: Array<number | null> = [];
    const rateTag =
      /<(?:nb|nx)?:?rate[^>]*>\s*([0-9]+[.,][0-9]+|[0-9]+)\s*<\/(?:nb|nx)?:?rate>/i.exec(
        raw,
      );
    if (rateTag) candidates.push(toNumber(rateTag[1]));

    const desc = /<description[^>]*>([^<]*)<\/description>/i.exec(raw)?.[1] ?? "";
    const descNum = /([0-9]{3}[.,][0-9]{2})\b/.exec(desc);
    if (descNum) candidates.push(toNumber(descNum[1]));

    for (const cand of candidates) {
      if (
        cand != null &&
        Number.isFinite(cand) &&
        cand >= PLAUSIBLE_MIN &&
        cand <= PLAUSIBLE_MAX
      ) {
        return cand;
      }
    }
    // Нашли USD, но число не похоже на правду — не молчим, честный null.
    return null;
  }
  return null;
}

function toNumber(s: string): number | null {
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

export interface FxGuardView {
  liveUsdKzt: number;
  source: FxSource;
  /** Дрейф в процентах: (live − frozen)/frozen × 100. */
  driftPct: number;
  band: "within" | "outside";
  badgeRu: string;
  sentenceRu: string;
}

/**
 * Полоса дрейфа: |drift| ≤ bandPct → «в силе», иначе «перевыпустить».
 * Граница ±2,0% включительно — обещание не должно умирать на ровном месте.
 */
export function fxDriftGuard(
  frozenUsdKzt: number,
  live: FxLive,
  opts?: { bandPct?: number },
): FxGuardView {
  const bandPct = opts?.bandPct ?? FX_BAND_PCT;
  const driftPct =
    frozenUsdKzt > 0 ? ((live.usdKzt - frozenUsdKzt) / frozenUsdKzt) * 100 : 0;
  const within = Math.abs(driftPct) <= bandPct + 1e-9;
  const driftTxt = `${driftPct > 0 ? "+" : ""}${driftPct.toFixed(1).replace(".", ",")}%`;
  const fromTxt =
    live.source === "nbk" ? "НБК сейчас" : "НБК молчит · допущение";
  const badgeRu = within ? "КУРС В ПОЛОСЕ" : "КУРС ВНЕ ПОЛОСЫ";
  const sentenceRu = within
    ? `Курс заморожен ${formatRate(frozenUsdKzt)} → ${fromTxt} ${formatRate(live.usdKzt)} (${driftTxt}). Внутри ±${bandPct.toString().replace(".", ",")}% — обещание в силе, ничего не делаем.`
    : `Курс заморожен ${formatRate(frozenUsdKzt)} → ${fromTxt} ${formatRate(live.usdKzt)} (${driftTxt}). Вне ±${bandPct.toString().replace(".", ",")}% — цифра обещания устарела. Это не «пересчитать потом»: выпустить v2 с новым отпечатком, старую версию не переписывать.`;
  return {
    liveUsdKzt: live.usdKzt,
    source: live.source,
    driftPct,
    band: within ? "within" : "outside",
    badgeRu,
    sentenceRu,
  };
}

export interface FxShelfImpact {
  shelfFrozenPerUnit: number;
  shelfLivePerUnit: number;
  /** На сколько подорожала бы полка при сегодняшнем курсе. */
  diffPerUnit: number;
  sentenceRu: string;
}

/**
 * Влияние живого курса на полку — полный пересчёт quoteFor по замороженному
 * маршруту с живым курсом. Долларовые строки едут, тенговые (декларация) — нет:
 * это видно в цифре, потому что это правда, а не пропорция.
 */
export function fxShelfImpact(
  record: Pick<PromiseRecord, "shipment" | "routeId" | "fx" | "shelfCostPerUnit" | "postId">,
  liveUsdKzt: number,
): FxShelfImpact | null {
  const scale = record.fx.usdKzt > 0 ? liveUsdKzt / record.fx.usdKzt : 1;
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const liveFx: FxRates = {
    ...fxFromAssumptions(),
    ...record.fx,
    usdKzt: liveUsdKzt,
    // Прочие валюты двигаем той же пропорцией честно: у нас нет их live-квоты.
    eurKzt: Math.round(record.fx.eurKzt * scale),
    cnyKzt: Math.round(record.fx.cnyKzt * scale),
    uzsKzt: record.fx.uzsKzt, // сумы на копейку — не трогаем
  };
  const q = quoteFor(record.shipment, record.routeId as RouteId, liveFx, undefined, {
    skipEta: true,
  });
  const shelfLive = q.shelfCostPerUnit;
  const diff = shelfLive - record.shelfCostPerUnit;
  const sign = diff >= 0 ? "+" : "−";
  const sentenceRu =
    diff === 0
      ? "Полка не изменилась: курс не участвует в этих строках."
      : `Полка при сегодняшнем курсе: ${Math.round(shelfLive).toLocaleString("ru-RU")} ₸/ед (${sign}${Math.abs(Math.round(diff)).toLocaleString("ru-RU")} к замороженной). Декларация в ₸ от курса не зависит — остальное едет.`;
  return {
    shelfFrozenPerUnit: record.shelfCostPerUnit,
    shelfLivePerUnit: shelfLive,
    diffPerUnit: diff,
    sentenceRu,
  };
}

function formatRate(n: number): string {
  return n.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
}

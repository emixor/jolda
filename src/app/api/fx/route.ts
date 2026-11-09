import { NextResponse } from "next/server";
import {
  NBK_RSS_URL,
  parseNbkUsdRate,
  FX_FALLBACK_USD_KZT,
  type FxLive,
} from "@/engine";

export const dynamic = "force-dynamic";

/**
 * GET /api/fx — живой USD/KZT из RSS НБК с честным фолбэком.
 *
 * Правила:
 *  — никогда не 5xx: НБК недоступен → 200 с source:"fallback" и допущением 453;
 *  — кэш в памяти 10 минут: деградация НБК не превращается в DDoS;
 *  — таймаут 3,5 с: демо живёт без сети, страница не ждёт биржу.
 */

const CACHE_TTL_MS = 10 * 60 * 1000;
let cached: { at: number; live: FxLive } | null = null;

const FALLBACK_NOTE =
  "НБК не отвечает — работаем на допущении 453 ₸/USD (не биржа). Обещания замораживаются на этом допущении честно и с ярлыком.";

function fallbackLive(): FxLive {
  return {
    usdKzt: FX_FALLBACK_USD_KZT,
    source: "fallback",
    fetchedAtIso: new Date().toISOString(),
    noteRu: FALLBACK_NOTE,
  };
}

async function fetchNbk(): Promise<FxLive> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const res = await fetch(NBK_RSS_URL, {
      signal: ctrl.signal,
      headers: { "User-Agent": "jolda-demo/1.0 (+trade calculator, hackathon)" },
      cache: "no-store",
    });
    if (!res.ok) return fallbackLive();
    const xml = await res.text();
    const rate = parseNbkUsdRate(xml);
    if (rate == null) return fallbackLive();
    return {
      usdKzt: rate,
      source: "nbk",
      fetchedAtIso: new Date().toISOString(),
      noteRu: `Официальный курс НБК на сегодня: ${rate.toLocaleString("ru-RU", {
        maximumFractionDigits: 2,
      })} ₸/USD. Источник — RSS НБК, цитируется в реестре источников.`,
    };
  } catch {
    return fallbackLive();
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  const now = Date.now();
  let live: FxLive;
  if (cached && now - cached.at < CACHE_TTL_MS) {
    live = cached.live;
  } else {
    live = await fetchNbk();
    cached = { at: now, live };
  }
  return NextResponse.json(
    {
      ok: true,
      usdKzt: live.usdKzt,
      source: live.source,
      fetchedAtIso: live.fetchedAtIso,
      noteRu: live.noteRu,
      assumedUsdKzt: FX_FALLBACK_USD_KZT,
      driftPctVsAssumption:
        FX_FALLBACK_USD_KZT > 0
          ? Math.round(((live.usdKzt - FX_FALLBACK_USD_KZT) / FX_FALLBACK_USD_KZT) * 1000) / 10
          : 0,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

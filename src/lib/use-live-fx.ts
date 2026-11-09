"use client";
/**
 * Живой курс НБК — один запрос на всё приложение.
 * Погода, обещание и дрейф-монитор шарят модульный кэш:
 * три карточки не делают три запроса к НБК.
 */
import * as React from "react";
import type { FxLive } from "@/engine";
import { FX_FALLBACK_USD_KZT } from "@/engine";

interface Shared {
  live: FxLive;
  at: number;
}

let shared: Shared | null = null;
let inflight: Promise<FxLive> | null = null;

const TTL_MS = 9 * 60 * 1000; // чуть меньше серверного кэша — не границу

async function loadLive(): Promise<FxLive> {
  if (shared && Date.now() - shared.at < TTL_MS) return shared.live;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch("/api/fx", { cache: "no-store" });
      if (!res.ok) throw new Error("bad status");
      const d = (await res.json()) as {
        usdKzt?: number;
        source?: "nbk" | "fallback";
        fetchedAtIso?: string;
        noteRu?: string;
      };
      const live: FxLive = {
        usdKzt:
          typeof d.usdKzt === "number" && d.usdKzt >= 300 && d.usdKzt <= 600
            ? d.usdKzt
            : FX_FALLBACK_USD_KZT,
        source: d.source === "nbk" ? "nbk" : "fallback",
        fetchedAtIso: d.fetchedAtIso ?? new Date().toISOString(),
        noteRu: d.noteRu ?? "",
      };
      shared = { live, at: Date.now() };
      return live;
    } catch {
      // Демо живёт без сети: честный фолбэк, не вечный спиннер.
      const live: FxLive = {
        usdKzt: FX_FALLBACK_USD_KZT,
        source: "fallback",
        fetchedAtIso: new Date().toISOString(),
        noteRu: "НБК не отвечает — работаем на допущении 453 ₸/USD (не биржа).",
      };
      shared = { live, at: Date.now() };
      return live;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export function useLiveFx(): { live: FxLive | null; loading: boolean } {
  const [live, setLive] = React.useState<FxLive | null>(
    shared && Date.now() - shared.at < TTL_MS ? shared.live : null,
  );
  const [loading, setLoading] = React.useState(live == null);

  React.useEffect(() => {
    if (live != null) return;
    let dead = false;
    loadLive().then((l) => {
      if (!dead) {
        setLive(l);
        setLoading(false);
      }
    });
    return () => {
      dead = true;
    };
  }, []);

  return { live, loading };
}

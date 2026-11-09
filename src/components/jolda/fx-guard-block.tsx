"use client";
/**
 * FX-страховка обещания: живой курс НБК против замороженного.
 * Полоса ±2%: внутри — «в силе», снаружи — «выпустить v2».
 * Влияние на полку — полный пересчёт движком, не пропорция.
 * Фолбэк честно помечен: допущение — не биржа.
 */
import * as React from "react";
import { fxDriftGuard, fxShelfImpact, type FxLive } from "@/engine";
import type { PromiseRecord } from "@/engine/types";
import { useLiveFx } from "@/lib/use-live-fx";
import { cn } from "@/lib/utils";
import { Activity } from "lucide-react";

export function FxGuardBlock({ record }: { record: PromiseRecord }) {
  const { live, loading } = useLiveFx();

  if (loading) {
    return (
      <p className="text-[11px] text-ink-soft mt-1.5">
        Курс НБК — спрашиваю… (страховка обещания)
      </p>
    );
  }
  if (!live) return null;

  const guard = fxDriftGuard(record.fx.usdKzt, live);
  const impact = fxShelfImpact(record, live.usdKzt);
  const within = guard.band === "within";

  return (
    <div
      className={cn(
        "mt-2 pt-2 border-t border-dashed border-line",
        within ? "text-ink-soft" : "text-risk",
      )}
    >
      <p className="flex items-center gap-1.5 text-[11px] leading-snug">
        <span
          className={cn(
            "text-[9px] font-bold px-1.5 py-0.5 rounded-sm border shrink-0",
            within
              ? "bg-good-soft/70 border-good/40 text-good"
              : "bg-risk-soft/70 border-risk/40 text-risk",
          )}
        >
          <Activity className="inline size-2.5 mr-0.5" aria-hidden />
          {guard.badgeRu}
        </span>
        <span className="tnum">{guard.sentenceRu}</span>
      </p>
      {impact && impact.diffPerUnit !== 0 && (
        <p className={cn("text-[11px] leading-snug mt-1 tnum", impact.diffPerUnit > 0 ? "text-saffron" : "text-good")}>
          {impact.sentenceRu}
        </p>
      )}
      {live.source === "fallback" && (
        <p className="text-[10px] text-ink-soft/70 mt-1">{live.noteRu}</p>
      )}
    </div>
  );
}

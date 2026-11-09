"use client";
/**
 * Решение: не «оценка», а действие. Вердикт → БРАТЬ/ТОРГ/ЖДАТЬ/ОТКАЗ,
 * и главное — ЧТО ПЕРЕВЕРНЁТ решение: пороги (цена поставщика, курс,
 * терминал Достыка, очередь) считает движок бинарным поиском.
 */
import * as React from "react";
import { decisionThresholds } from "@/engine";
import type { LandedOverrides } from "@/engine/landed";
import type { Shipment } from "@/engine/types";
import { useJolda, whatIfOverrides } from "@/lib/store";
import { getCopy } from "@/copy";
import { cn } from "@/lib/utils";
import { Compass } from "lucide-react";

const ACTION_CLASS: Record<string, string> = {
  BUY: "bg-good text-white",
  RENEGOTIATE: "bg-saffron text-ink",
  WAIT: "bg-risk text-white",
  NO_DEAL: "bg-ink text-paper",
};

export function DecisionPanel({ shipment }: { shipment: Shipment }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const whatIf = useJolda((s) => s.whatIf);

  const overrides: LandedOverrides = whatIfOverrides(whatIf);
  const d = React.useMemo(
    () => decisionThresholds(shipment, overrides),
    [shipment, whatIf],
  );

  const currencySymbol =
    shipment.currency === "CNY" ? "¥" : shipment.currency === "USD" ? "$" : shipment.currency === "UZS" ? "сум" : "";
  const rows = (
    [
      d.maxExwUnitPrice != null
        ? {
            label: c.decision.maxExw,
            value: `${d.maxExwUnitPrice.toLocaleString("ru-RU")} ${currencySymbol}`,
          }
        : null,
      d.breakevenUsdKzt != null
        ? { label: c.decision.breakevenFx, value: `${d.breakevenUsdKzt.toLocaleString("ru-RU")} ₸` }
        : null,
      d.railVolumeFlipUnits != null
        ? {
            label: c.decision.volumeFlip,
            value: `${d.railVolumeFlipUnits.toLocaleString("ru-RU")} ${shipment.origin === "CN" ? "шт" : ""}`,
          }
        : null,
      d.queueFlipHours != null
        ? { label: c.decision.queueFlip, value: `${Math.round(d.queueFlipHours)} ч` }
        : null,
      d.ceilingHeadroomPct != null
        ? {
            label: c.decision.headroom,
            value:
              d.ceilingHeadroomPct >= 0
                ? `+${d.ceilingHeadroomPct.toFixed(1).replace(".", ",")}%`
                : `${d.ceilingHeadroomPct.toFixed(1).replace(".", ",")}% (${c.decision.headroomNegative})`,
          }
        : null,
    ] as Array<{ label: string; value: string } | null>
  ).filter((r): r is { label: string; value: string } => r != null);

  return (
    <section aria-label={c.decision.title} className="mb-4">
      <div className="bg-ink text-paper rounded-jolda p-4 relative overflow-hidden">
        <div
          aria-hidden
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage: "radial-gradient(circle at 90% 10%, #E0A106 0%, transparent 50%)",
          }}
        />
        <div className="flex items-start gap-3">
          <Compass className="size-5 shrink-0 mt-0.5 text-saffron" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] uppercase tracking-[0.14em] text-paper/70">{c.decision.title}</p>
            <div className="flex flex-wrap items-center gap-2 mt-1.5">
              <span
                className={cn(
                  "stamp !text-[12px] !px-2.5 !py-1",
                  ACTION_CLASS[d.action] ?? "bg-paper text-ink",
                )}
              >
                {c.decision.action[d.action]}
              </span>
              <p className="text-sm font-semibold leading-snug">{d.headlineRu}</p>
            </div>
            {d.reasonsRu.length > 0 && (
              <ul className="mt-2 space-y-1">
                {d.reasonsRu.map((r, i) => (
                  <li key={i} className="text-[11px] text-paper/70 leading-snug">— {r}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {rows.length > 0 && (
          <div className="mt-3 pt-3 border-t border-paper/20">
            <p className="text-[10px] uppercase tracking-wide text-paper/60 mb-1.5 font-semibold">
              {c.decision.thresholdsTitle}
            </p>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
              {rows.map((r) => (
                <div key={r.label} className="flex items-baseline justify-between gap-2 min-w-0">
                  <dt className="text-[11px] text-paper/70 leading-tight">{r.label}</dt>
                  <dd className="text-xs font-bold tnum text-right">{r.value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-[10px] text-paper/50 leading-snug">{c.decision.computedNote}</p>
          </div>
        )}
      </div>
    </section>
  );
}

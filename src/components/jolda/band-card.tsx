"use client";
/**
 * Полоса цены: P10/P50/P90 себестоимости полки победителя + безопасная цена.
 * Монте-Карло гоняет тот же движок; правила не варьируются — они записаны.
 */
import * as React from "react";
import { monteCarloShelf, BAND_ASSUMPTIONS_LABEL } from "@/engine/band";
import { verdictFor } from "@/engine/landed";
import { formatKzt, roundKzt } from "@/engine/money";
import type { LandedResult, Shipment, Verdict } from "@/engine/types";
import { useJolda, whatIfOverrides } from "@/lib/store";
import { getCopy } from "@/copy";
import { VerdictBadge } from "./bits";
import { cn } from "@/lib/utils";
import { Waves } from "lucide-react";

const VERDICT_RU: Record<Verdict, string> = {
  SELLS: "ПРОДАЁТСЯ",
  TIGHT: "ВПРИТЫК",
  NO_SELL: "НЕ ПРОДАЁТСЯ",
  BURN: "СГОРИТ",
};

export function BandCard({ shipment, landed }: { shipment: Shipment; landed: LandedResult }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const whatIf = useJolda((s) => s.whatIf);
  const overrides = whatIfOverrides(whatIf);

  const winner = landed.quotes.find((q) => q.isWinner) ?? landed.quotes[0];
  const winnerRouteId = winner?.routeId;
  const band = React.useMemo(
    () => (winner?.applicable && winnerRouteId ? monteCarloShelf(shipment, winnerRouteId, overrides, { runs: 800 }) : null),
    [shipment, winnerRouteId, winner?.applicable, overrides],
  );

  if (!band || !winner) return null;

  // Шкала полосы: P10…P90 с маркерами.
  const span = Math.max(1, band.p90Kzt - band.p10Kzt);
  const pct = (v: number) => Math.round(((v - band.p10Kzt) / span) * 100);

  return (
    <section aria-label={c.band.title} className="mb-4">
      <div className="bg-card border border-line rounded-jolda p-4">
        <p className="text-[11px] uppercase tracking-wide text-ink-soft mb-2 font-semibold flex items-center gap-1.5">
          <Waves className="size-3.5" aria-hidden /> {c.band.title}
        </p>

        <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <div>
            <p className="text-[10px] uppercase tracking-wide text-ink-soft">{c.band.p50}</p>
            <p className="shelf-price text-[clamp(1.9rem,7vw,2.8rem)] tnum">
              {band.p50Kzt.toLocaleString("ru-RU")}
            </p>
          </div>
          <dl className="text-xs space-y-0.5 ml-auto text-right">
            <div className="flex justify-end gap-2">
              <dt className="text-ink-soft">{c.band.p10}</dt>
              <dd className="tnum font-semibold">{band.p10Kzt.toLocaleString("ru-RU")}</dd>
            </div>
            <div className="flex justify-end gap-2">
              <dt className="text-ink-soft">{c.band.p90}</dt>
              <dd className="tnum font-semibold">{band.p90Kzt.toLocaleString("ru-RU")}</dd>
            </div>
            <div className="flex justify-end gap-2">
              <dt className="text-ink-soft">{c.band.point}</dt>
              <dd className="tnum text-ink-soft">{band.pointKzt.toLocaleString("ru-RU")}</dd>
            </div>
          </dl>
        </div>

        {/* Полоса P10—P90 */}
        <div
          className="relative h-6 mt-3 rounded-jolda overflow-hidden border border-line bg-paper-deep/60"
          role="img"
          aria-label={`Полоса P10—P90: ${band.p10Kzt} — ${band.p90Kzt} тенге, медиана ${band.p50Kzt}`}
        >
          <div
            className="absolute inset-y-0 left-0 bg-saffron/25"
            style={{ width: "100%" }}
            aria-hidden
          />
          <div
            className="absolute inset-y-0 left-0 bg-saffron/50"
            style={{ width: `${pct(band.p50Kzt)}%` }}
            aria-hidden
          />
          <span
            className="absolute top-0 bottom-0 w-0.5 bg-ink"
            style={{ left: `${pct(band.p50Kzt)}%` }}
            aria-hidden
          />
          {shipment.bazaarCeiling != null && shipment.bazaarCeiling > band.p10Kzt * 0.8 && shipment.bazaarCeiling < band.p90Kzt * 1.2 && (
            <span
              className="absolute top-0 bottom-0 border-l-2 border-dashed border-risk"
              style={{
                left: `${Math.max(0, Math.min(100, pct(roundKzt(shipment.bazaarCeiling / (1 + shipment.targetMarginPct / 100)))))}%`,
              }}
              title={`Потолок ${shipment.bazaarCeiling.toLocaleString("ru-RU")} ₸ → полка-безубыток ${roundKzt(shipment.bazaarCeiling / (1 + shipment.targetMarginPct / 100)).toLocaleString("ru-RU")} ₸`}
              aria-label="Потолок базара на шкале полосы"
            />
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold">
            {c.band.safePrice}: <span className="tnum">{formatKzt(band.safePriceKzt)}</span>
          </span>
          <span className="text-ink-soft">
            {c.band.verdictAt}: <VerdictBadge verdict={band.verdictAtP50} label={VERDICT_RU[band.verdictAtP50]} />{" "}
            / <VerdictBadge verdict={band.verdictAtP90} label={VERDICT_RU[band.verdictAtP90]} />
          </span>
        </div>

        <p className={cn("mt-2 text-[11px] text-ink-soft leading-relaxed")}>{band.sentenceRu}</p>
        <p className="mt-1.5 text-[10px] text-ink-soft/80 leading-snug border-t border-line pt-1.5">
          {c.band.note}
        </p>
      </div>
    </section>
  );
}

export { VERDICT_RU };

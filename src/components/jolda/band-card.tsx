"use client";
/**
 * Полоса цены: P10/P50/P90 себестоимости полки победителя + безопасная цена.
 * Монте-Карло гоняет тот же движок; правила не варьируются — они записаны.
 *
 * Полоса читается без инструкции: концы подписаны значениями, медиана —
 * жирная черта, точечная оценка — ромб, потолок базара — красный пунктир.
 */
import * as React from "react";
import { monteCarloShelf } from "@/engine/band";
import { formatKzt, roundKzt } from "@/engine/money";
import type { LandedResult, Shipment } from "@/engine/types";
import { useJolda, whatIfOverrides } from "@/lib/store";
import { getCopy } from "@/copy";
import { VerdictBadge } from "./bits";
import { cn } from "@/lib/utils";
import { Waves } from "lucide-react";

export function BandCard({ shipment, landed }: { shipment: Shipment; landed: LandedResult }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const whatIf = useJolda((s) => s.whatIf);
  const overrides = whatIfOverrides(whatIf);

  const winner = landed.quotes.find((q) => q.isWinner) ?? landed.quotes[0];
  const winnerRouteId = winner?.routeId;
  const band = React.useMemo(
    () => (winner?.applicable && winnerRouteId ? monteCarloShelf(shipment, winnerRouteId, overrides) : null),
    [shipment, winnerRouteId, winner?.applicable, overrides],
  );

  if (!band || !winner) return null;

  // Шкала полосы: чуть шире P10…P90, чтобы маркеры не липли к краям.
  const lo = band.p10Kzt - (band.p90Kzt - band.p10Kzt) * 0.08;
  const hi = band.p90Kzt + (band.p90Kzt - band.p10Kzt) * 0.08;
  const span = Math.max(1, hi - lo);
  const pct = (v: number) => Math.max(0, Math.min(100, ((v - lo) / span) * 100));

  const ceilingShelf =
    shipment.bazaarCeiling != null && shipment.targetMarginPct >= 0
      ? roundKzt(shipment.bazaarCeiling / (1 + shipment.targetMarginPct / 100))
      : null;
  const ceilingOnScale =
    ceilingShelf != null && ceilingShelf > lo * 0.85 && ceilingShelf < hi * 1.15;
  const pointOnScale = band.pointKzt >= lo && band.pointKzt <= hi;

  return (
    <section aria-label={c.band.title} className="mb-6">
      <div className="bg-card border border-line rounded-jolda p-4 sm:p-5">
        <p className="kicker mb-3 flex items-center gap-1.5">
          <Waves className="size-3.5" aria-hidden /> {c.band.title}
        </p>

        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div>
            <p className="text-xs uppercase tracking-wide text-ink-soft font-semibold">{c.band.p50}</p>
            <p className="shelf-price text-[clamp(1.9rem,6vw,2.6rem)] tnum">
              {band.p50Kzt.toLocaleString("ru-RU")}
            </p>
          </div>
          <dl className="text-[13px] space-y-1 ml-auto text-right">
            <div className="flex justify-end gap-3">
              <dt className="text-ink-soft">{c.band.p10}</dt>
              <dd className="tnum font-semibold">{band.p10Kzt.toLocaleString("ru-RU")}</dd>
            </div>
            <div className="flex justify-end gap-3">
              <dt className="text-ink-soft">{c.band.p90}</dt>
              <dd className="tnum font-semibold">{band.p90Kzt.toLocaleString("ru-RU")}</dd>
            </div>
            <div className="flex justify-end gap-3">
              <dt className="text-ink-soft">{c.band.point}</dt>
              <dd className="tnum text-ink-soft">{band.pointKzt.toLocaleString("ru-RU")}</dd>
            </div>
          </dl>
        </div>

        {/* Полоса P10—P90 с подписанными концами и маркерами */}
        <figure className="mt-4" aria-hidden={false}>
          <div
            className="relative h-7 rounded-jolda overflow-hidden border border-line bg-paper-deep/60"
            role="img"
            aria-label={`Полоса P10—P90: ${band.p10Kzt} — ${band.p90Kzt} тенге, медиана ${band.p50Kzt}`}
          >
            {/* Асимметрия: P10→P50 светлее, P50→P90 темнее — правый хвост тяжелее */}
            <div
              className="absolute inset-y-0 bg-saffron/20"
              style={{ left: `${pct(band.p10Kzt)}%`, width: `${pct(band.p50Kzt) - pct(band.p10Kzt)}%` }}
            />
            <div
              className="absolute inset-y-0 bg-saffron/45"
              style={{ left: `${pct(band.p50Kzt)}%`, width: `${pct(band.p90Kzt) - pct(band.p50Kzt)}%` }}
            />
            {/* Медиана */}
            <span
              className="absolute top-0 bottom-0 w-[3px] bg-ink -translate-x-1/2"
              style={{ left: `${pct(band.p50Kzt)}%` }}
            />
            {/* Точечная оценка — ромб */}
            {pointOnScale && (
              <span
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-2.5 rotate-45 border border-ink bg-paper"
                style={{ left: `${pct(band.pointKzt)}%` }}
                title={`${c.band.point}: ${band.pointKzt.toLocaleString("ru-RU")}`}
              />
            )}
            {/* Потолок базара (полка-безубыток) */}
            {ceilingOnScale && ceilingShelf != null && (
              <span
                className="absolute top-0 bottom-0 border-l-2 border-dashed border-risk -translate-x-1/2"
                style={{ left: `${pct(ceilingShelf)}%` }}
                title={`${c.composer.fields.ceiling.split(",")[0]} → ${ceilingShelf.toLocaleString("ru-RU")} ₸`}
              />
            )}
          </div>
          {/* Подписи концов — значения, не орнамент */}
          <div className="mt-1.5 flex justify-between text-xs text-ink-soft tnum">
            <span className="font-semibold">
              {c.band.p10} · {band.p10Kzt.toLocaleString("ru-RU")}
            </span>
            <span className="text-ink-soft/70">
              {c.band.p50} · {band.p50Kzt.toLocaleString("ru-RU")}
            </span>
            <span className="font-semibold">
              {c.band.p90} · {band.p90Kzt.toLocaleString("ru-RU")}
            </span>
          </div>
        </figure>

        <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <span className="font-semibold">
            {c.band.safePrice}: <span className="tnum">{formatKzt(band.safePriceKzt)}</span>
          </span>
          <span className="text-ink-soft flex items-center gap-1.5 flex-wrap">
            {c.band.verdictAt}:
            <VerdictBadge verdict={band.verdictAtP50} label={c.verdicts[band.verdictAtP50]} />
            <span aria-hidden>/</span>
            <VerdictBadge verdict={band.verdictAtP90} label={c.verdicts[band.verdictAtP90]} />
          </span>
        </div>

        <p className={cn("mt-2.5 text-[13px] text-ink-soft leading-relaxed")}>{band.sentenceRu}</p>
        <p className="mt-2 text-xs text-ink-soft leading-snug border-t border-line pt-2">
          {c.band.note}
        </p>
      </div>
    </section>
  );
}

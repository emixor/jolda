"use client";
/**
 * Карточки коридоров. Победитель — первым, с печатью «эта полка живая».
 * Полка — самая громкая цифра экрана. Фрахт — мелко, чтобы глаз учился.
 * Раскрытие: водопад, календарь кошелька, ловушка капитала, отсрочка,
 * P10/P50/P90, альтернативный пост, тарифный обрыв.
 */
import * as React from "react";
import {
  computeLanded,
  uzPostAlternatives,
  buildCalendar,
  computeTrap,
  computeDeferral,
  interestFreeNote,
  getRoute,
  getPost,
  formatKzt,
  CORRIDORS,
  tariffCliff,
} from "@/engine";
import type { LandedResult, RouteQuote, Shipment } from "@/engine/types";
import { useJolda, whatIfOverrides } from "@/lib/store";
import { getCopy } from "@/copy";
import { Kzt, SectionTitle, VerdictBadge } from "./bits";
import { Waterfall } from "./waterfall";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatArrival } from "@/engine/promise";
import { ChevronDown, Snowflake, Timer, Wallet, AlarmClock } from "lucide-react";
import { DelayMessageButton } from "./delay-message";
import type { LandedOverrides } from "@/engine/landed";

export function RouteCards({
  shipment,
  landed,
}: {
  shipment: Shipment;
  landed: LandedResult;
}) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);

  return (
    <section aria-label={c.routes.title}>
      <SectionTitle>{c.routes.title}</SectionTitle>
      <div className="grid gap-3">
        {landed.quotes.map((q) => (
          <RouteCard key={`${q.routeId}-${q.postId ?? "x"}`} quote={q} shipment={shipment} landed={landed} />
        ))}
      </div>
    </section>
  );
}

export function winnerBadgeLabel(verdict: string, c: { routes: { winnerBadge: string; winnerBadgeBurn: string; winnerBadgeBestBad: string } }): string {
  // Печать «эта полка живая» — только когда полка действительно живая.
  if (verdict === "SELLS" || verdict === "TIGHT") return c.routes.winnerBadge;
  if (verdict === "BURN") return c.routes.winnerBadgeBurn;
  return c.routes.winnerBadgeBestBad;
}

function RouteCard({
  quote,
  shipment,
  landed,
}: {
  quote: RouteQuote;
  shipment: Shipment;
  landed: LandedResult;
}) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const expandedRouteId = useJolda((s) => s.expandedRouteId);
  const setExpandedRoute = useJolda((s) => s.setExpandedRoute);
  const setUzPost = useJolda((s) => s.setUzPost);

  const route = getRoute(quote.routeId);
  const post = quote.postId ? getPost(quote.postId) : undefined;
  const expanded = expandedRouteId === quote.routeId;
  const perUnit = landed.catalogRow.unitKind === "kg" ? c.routes.perKg : c.routes.perPiece;
  const alternatives = React.useMemo(
    () => (quote.routeId === "uz-truck" ? uzPostAlternatives(shipment) : []),
    [shipment, quote.routeId],
  );
  const whatIf = useJolda((s) => s.whatIf);
  const cliff = React.useMemo(
    () => tariffCliff(shipment, quote, whatIfOverrides(whatIf)),
    [shipment, quote, whatIf],
  );

  return (
    <article
      className={cn(
        "bg-card border rounded-jolda p-4 rise-in relative overflow-hidden",
        quote.isWinner ? "border-ink shadow-[4px_4px_0_0_var(--ink)]" : "border-line",
      )}
      aria-label={route.nameRu}
    >
      {quote.isWinner && (
        <span className="stamp absolute top-0 right-0 m-3 bg-paper text-center leading-tight max-w-[7rem] sm:max-w-[10rem]">
          {winnerBadgeLabel(quote.verdict, c)}
        </span>
      )}

      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        {/* Полка — самое громкое */}
        <div className="min-w-0 max-w-full sm:max-w-[calc(100%-10rem)]">
          <p className="text-[11px] uppercase tracking-wide text-ink-soft pr-32 sm:pr-28">{route.nameRu}</p>
          <div className="flex items-baseline gap-2 mt-1">
            <span
              className="shelf-price text-[clamp(2.4rem,9vw,3.6rem)]"
              aria-label={`Полка за единицу: ${formatKzt(quote.shelfCostPerUnit)}`}
            >
              {quote.shelfCostPerUnit.toLocaleString("ru-RU")}
            </span>
            <span className="text-sm font-semibold text-ink-soft">{perUnit}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-1.5">
            <VerdictBadge verdict={quote.verdict} label={c.verdicts[quote.verdict]} />
            <span className="text-xs text-ink-soft">{c.verdictExplain[quote.verdict]}</span>
          </div>
        </div>

        {/* Мелкие цифры учат глаз */}
        <dl className="ml-auto text-right text-xs space-y-1">
          <div className="flex justify-end gap-2">
            <dt className="text-ink-soft">{c.routes.suggested}</dt>
            <dd className="tnum font-semibold">
              <Kzt value={quote.suggestedPrice} />
            </dd>
          </div>
          <div className="flex justify-end gap-2">
            <dt className="text-ink-soft">{c.routes.freight}</dt>
            <dd className="tnum text-ink-soft">
              <Kzt value={quote.freightKzt} />
            </dd>
          </div>
          <div className="flex justify-end gap-2">
            <dt className="text-ink-soft">{c.routes.arrival}</dt>
            <dd className="tnum">{formatArrival(quote.eta.lowDays, quote.eta.highDays)}</dd>
          </div>
          <div className="flex justify-end gap-2">
            <dt className="text-ink-soft">{c.routes.eta} · {c.routes.median}</dt>
            <dd className="tnum text-ink-soft">
              {quote.eta.p50Days} {c.routes.days}
            </dd>
          </div>
        </dl>
      </div>

      {/* Риск-предложение */}
      <p className="mt-2.5 text-xs leading-relaxed text-ink-soft border-l-2 border-saffron pl-2.5">
        {quote.riskSentenceRu}
      </p>

      {/* Тарифный обрыв: окно прибытия накрывает границу правила */}
      {cliff && (
        <p className="mt-2 text-xs leading-relaxed bg-risk-soft/70 border border-risk/40 rounded-jolda px-2.5 py-2 flex gap-2">
          <AlarmClock className="size-4 shrink-0 mt-0.5 text-risk" aria-hidden />
          <span>
            <span className="font-bold text-risk">{c.timetravel.cliffTitle}:</span>{" "}
            {cliff.sentenceRu}
          </span>
        </p>
      )}

      {/* Терминальная лотерея отдельно, если вилка */}
      {quote.routeId === "cn-rail" && quote.terminalFairKzt != null && (
        <p className="mt-1.5 text-xs">
          <span className="text-risk font-semibold">{c.routes.terminalLottery}:</span>{" "}
          в полку положен верх вилки — середина это «если повезёт». {c.routes.terminalFair}{" "}
          <span className="tnum font-semibold">{formatKzt(quote.terminalFairKzt)}</span>.
        </p>
      )}

      {/* Альтернативный пост (UZ) */}
      {alternatives.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-ink-soft">{c.routes.postSwitch}:</span>
          {alternatives.map((alt) => (
            <Button
              key={alt.postId}
              variant="outline"
              size="sm"
              className="h-7 text-[11px] border-line bg-transparent hover:bg-accent"
              onClick={() => setUzPost(alt.postId)}
            >
              {getPost(alt.postId)?.name}: {formatKzt(alt.shelfCostPerUnit)} ·{" "}
              {c.verdicts[alt.verdict]}
            </Button>
          ))}
        </div>
      )}

      {/* Предупреждения движка */}
      {quote.warnings.length > 0 && (
        <ul className="mt-2 space-y-1">
          {quote.warnings.map((w) => (
            <li
              key={w.code}
              className={cn(
                "text-xs pl-2.5 border-l-2",
                w.code === "NO_ORIGIN" ||
                  w.code === "TARIFF_EXPIRED" ||
                  w.code === "TARIFF_NOT_YET" ||
                  w.code === "PHARMA_OUT_OF_SCOPE" ||
                  w.code === "POST_UNAVAILABLE"
                  ? "border-risk text-risk"
                  : "border-ink-soft text-ink-soft",
              )}
            >
              {w.textRu}
            </li>
          ))}
        </ul>
      )}

      {/* Спасательная фича для скоропортящегося груза или сгоревшего вердикта */}
      {(landed.catalogRow.delayClass === "produce" || quote.verdict === "BURN") && (
        <div className="mt-2.5">
          <DelayMessageButton shipment={shipment} landed={landed} quote={quote} />
        </div>
      )}

      <Button
        variant="ghost"
        size="sm"
        className="mt-2 h-7 px-2 text-xs text-ink-soft hover:text-ink"
        onClick={() => setExpandedRoute(expanded ? null : quote.routeId)}
        aria-expanded={expanded}
      >
        <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
        {expanded ? c.routes.hideDetails : c.routes.details}
      </Button>

      {expanded && (
        <div className="mt-3 pt-3 border-t border-line grid gap-4 rise-in">
          <Waterfall quote={quote} />
          <CalendarAndTrap shipment={shipment} quote={quote} />
          <p className="text-[11px] text-ink-soft flex items-center gap-1.5">
            <Snowflake className="size-3" />
            {c.routes.co2}: {quote.co2Kg} кг CO₂e · {route.distanceKm} км
          </p>
        </div>
      )}
    </article>
  );
}

/** Календарь кошелька + ловушка + отсрочка — один компактный блок. */
function CalendarAndTrap({ shipment, quote }: { shipment: Shipment; quote: RouteQuote }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const calendar = React.useMemo(() => buildCalendar(shipment, quote), [shipment, quote]);
  const trap = React.useMemo(() => computeTrap(shipment, quote), [shipment, quote]);
  const def30 = React.useMemo(
    () => computeDeferral(quote.dutyKzt + quote.vatKzt + quote.feeKzt, 30),
    [quote],
  );
  const def180 = React.useMemo(
    () => computeDeferral(quote.dutyKzt + quote.vatKzt + quote.feeKzt, 180),
    [quote],
  );

  return (
    <div className="bg-paper-deep/40 border border-line rounded-jolda p-3">
      <p className="text-[11px] uppercase tracking-wide text-ink-soft mb-2 font-semibold flex items-center gap-1.5">
        <Wallet className="size-3.5" /> {c.calendar.title}
      </p>
      <ol className="space-y-2">
        {calendar.map((stop) => (
          <li key={stop.key} className="flex items-start gap-2.5">
            <span className="stamp shrink-0 !text-[10px] !px-1.5 !py-0">
              день {stop.dayOffset}
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold">
                {stop.labelRu} — <span className="tnum">{formatKzt(stop.amountKzt)}</span>
              </p>
              <p className="text-[11px] text-ink-soft leading-snug">{stop.noteRu}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-2.5 text-xs font-semibold flex items-center gap-1.5">
        <Timer className="size-3.5 text-risk" />
        {c.calendar.trap}: <Kzt value={trap.trappedKzt} className="text-risk" />
        <span className="font-normal text-ink-soft">({trap.daysToSell} дн × {trap.annualRatePct}%)</span>
      </p>
      <div className="mt-2 text-[11px] text-ink-soft leading-relaxed border-t border-line pt-2">
        <p className="font-semibold text-ink">{c.calendar.deferral}:</p>
        <p className="tnum">
          {c.calendar.days30}: {formatKzt(def30.interestKzt)} · {c.calendar.days180}:{" "}
          {formatKzt(def180.interestKzt)} — {c.calendar.interestFree}.
        </p>
      </div>
    </div>
  );
}

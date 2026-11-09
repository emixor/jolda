"use client";
/**
 * Стол: интро кейса, герой-полка, полоса цены, погода, композер, развилка,
 * маршруты, кроссовер, префлайт, «спросите сначала», решение, обещание,
 * пульс, что-если. Мобильная: полка первой.
 *
 * Герой читается за две секунды: товар → полка → вердикт → потолок →
 * что делать дальше. Остальное — поддержка, не конкуренция.
 */
import * as React from "react";
import { computeLanded, getStory, getRoute, ASSUMPTIONS } from "@/engine";
import { useJolda, whatIfOverrides } from "@/lib/store";
import { getCopy } from "@/copy";
import { StepsStrip } from "./steps-strip";
import { WeatherStrip } from "./weather-strip";
import { Composer } from "./composer";
import { ForkPanel } from "./fork-panel";
import { RouteCards } from "./route-cards";
import { PreflightPanel } from "./preflight-panel";
import { DriverCard } from "./driver-card";
import { PromiseCard } from "./promise-card";
import { PulsePanel } from "./pulse-panel";
import { WhatIfPanel } from "./whatif-panel";
import { DecisionPanel } from "./decision-panel";
import { CrossoverPanel } from "./crossover-panel";
import { BandCard } from "./band-card";
import { VoiPanel } from "./voi-panel";
import { VerdictBadge } from "./bits";
import { formatKzt } from "@/engine/money";
import { Button } from "@/components/ui/button";
import { ArrowRight, Snowflake } from "lucide-react";

export function DeskView() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const shipment = useJolda((s) => s.shipment);
  const whatIf = useJolda((s) => s.whatIf);
  const storyId = useJolda((s) => s.storyId);

  const landed = React.useMemo(
    () => computeLanded(shipment, whatIfOverrides(whatIf)),
    [shipment, whatIf],
  );
  const winner = landed.quotes.find((q) => q.isWinner) ?? landed.quotes[0];
  const perUnit = landed.catalogRow.unitKind === "kg" ? c.routes.perKg : c.routes.perPiece;
  const overrides = whatIfOverrides(whatIf);
  const story = getStory(storyId ?? "");
  const unitWord = landed.catalogRow.unitKind === "kg" ? c.common.units.kg : c.common.units.pieces;

  // Запас к потолку: цена с маржой против потолка базара.
  const ceiling = shipment.bazaarCeiling;
  const headroomPct =
    ceiling != null && ceiling > 0 ? ((ceiling - winner.suggestedPrice) / ceiling) * 100 : null;

  // Подпись маршрута под полосой цены: на узких карточках — без скобок,
  // чтобы не резать строку посреди слова (эллипсис выглядит как брак).
  const routeName = getRoute(winner.routeId)?.nameRu ?? "";
  const routeShort = routeName.split(" (")[0];

  return (
    <div>
      {/* Интро кейса: компактный контекст, не баннер */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 max-w-2xl">
          <p className="kicker">{c.desk.introKicker}</p>
          <p className="mt-1 text-[15px] leading-relaxed text-ink-soft">{c.desk.introLead}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
          <span className="border border-line rounded-full px-2.5 py-1 bg-card">
            {c.desk.caseLabel}: {story ? (locale === "kz" ? story.chipKz : story.chip) : "—"}
          </span>
          <span className="border border-line rounded-full px-2.5 py-1 bg-card tnum">
            {c.desk.asOfLabel} {ASSUMPTIONS.asOfLabel}
          </span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* Левая колонка (десктоп): ввод */}
        <div className="order-2 lg:order-1 min-w-0">
          <WeatherStrip />
          <Composer />
          <div id="preflight-panel" className="scroll-mt-24">
            <PreflightPanel shipment={shipment} />
          </div>
          <DriverCard shipment={shipment} winner={winner} />
          <VoiPanel shipment={shipment} />
          <WhatIfPanel shipment={shipment} />
        </div>

        {/* Правая колонка: полка и маршруты */}
        <div className="order-1 lg:order-2 min-w-0">
          <StepsStrip />

          {/* Герой: ответ на «что на полке» за две секунды */}
          <div
            id="shelf-hero"
            className="mb-6 bg-ink text-paper rounded-jolda p-5 sm:p-6 relative overflow-hidden scroll-mt-20"
          >
            <div
              aria-hidden
              className="absolute inset-0 opacity-[0.05]"
              style={{
                backgroundImage:
                  "radial-gradient(circle at 85% 15%, #E0A106 0%, transparent 45%)",
              }}
            />
            <div className="relative">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                <p className="text-xs uppercase tracking-[0.14em] text-paper/70 font-semibold">
                  {landed.catalogRow.nameRu} · {shipment.pieces.toLocaleString("ru-RU")}{" "}
                  {unitWord} · {c.city}
                </p>
                <VerdictBadge
                  verdict={winner.verdict}
                  label={c.verdicts[winner.verdict]}
                  className="!text-sm !px-3 !py-1.5"
                />
              </div>

              <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-3">
                <div>
                  <p className="text-[11px] uppercase tracking-[0.14em] text-paper/60 font-semibold">
                    {c.desk.shelfLabel}
                  </p>
                  <div className="flex items-baseline gap-2 mt-1">
                    <span
                      className="shelf-price text-[clamp(2.6rem,10vw,4.2rem)] text-paper"
                      aria-label={`${c.desk.shelfLabel}: ${formatKzt(winner.shelfCostPerUnit)}`}
                    >
                      {winner.shelfCostPerUnit.toLocaleString("ru-RU")}
                    </span>
                    <span className="text-base font-semibold text-paper/70">{perUnit}</span>
                  </div>
                </div>
                <div className="pb-1.5 min-w-0">
                  <p className="text-[13px] text-paper/80 leading-snug tnum">
                    {c.routes.suggested}:{" "}
                    <span className="font-bold text-paper">{formatKzt(winner.suggestedPrice)}</span>{" "}
                    · {c.routes.freight}: {formatKzt(winner.freightKzt)}
                  </p>
                  {ceiling != null && (
                    <p className="text-[13px] text-paper/80 leading-snug tnum mt-0.5">
                      {c.composer.fields.ceiling.split(",")[0]}:{" "}
                      <span className="font-bold text-paper">{formatKzt(ceiling)}</span>
                      {headroomPct != null && (
                        <span
                          className={
                            headroomPct >= 0
                              ? "ml-1.5 text-good-soft font-semibold"
                              : "ml-1.5 text-risk-soft font-semibold"
                          }
                        >
                          ({headroomPct >= 0 ? "+" : ""}
                          {headroomPct.toFixed(1).replace(".", ",")}% {c.desk.vsCeiling})
                        </span>
                      )}
                    </p>
                  )}
                </div>
              </div>

              {/* Полоска «цена против потолка» — глазом, без калькулятора */}
              {ceiling != null && ceiling > 0 && (
                <div className="@container mt-3 max-w-md" aria-hidden>
                  <div className="h-1.5 rounded-full bg-paper/20 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-saffron"
                      style={{
                        width: `${Math.max(3, Math.min(100, (winner.suggestedPrice / ceiling) * 100))}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-baseline justify-between gap-x-3 text-[11px] text-paper/60 mt-1 tnum">
                    <span className="whitespace-nowrap">{formatKzt(winner.suggestedPrice)}</span>
                    <span className="min-w-0 truncate text-center text-paper/40">
                      <span className="@min-[420px]:hidden">{routeShort}</span>
                      <span className="hidden @min-[420px]:inline">{routeName}</span>
                    </span>
                    <span className="whitespace-nowrap">{formatKzt(ceiling)}</span>
                  </div>
                </div>
              )}

              <p className="text-[13px] text-paper/75 mt-3 leading-relaxed max-w-xl">
                {winner.riskSentenceRu}
              </p>

              {/* Следующий шаг — явный */}
              <Button
                onClick={() =>
                  document
                    .getElementById("promise-anchor")
                    ?.scrollIntoView({ behavior: "smooth", block: "start" })
                }
                className="mt-4 h-11 bg-saffron text-ink hover:bg-saffron/90 text-sm font-semibold"
              >
                <Snowflake className="size-4" /> {c.desk.goPromise}
                <ArrowRight className="size-4" aria-hidden />
              </Button>
            </div>
          </div>

          <BandCard shipment={shipment} landed={landed} />

          <DecisionPanel shipment={shipment} />

          <div id="routes-anchor" className="scroll-mt-24">
            <RouteCards shipment={shipment} landed={landed} />
          </div>
          {shipment.origin === "CN" && (
            <CrossoverPanel shipment={shipment} overrides={overrides} />
          )}
          <ForkPanel shipment={shipment} />
          <div id="promise-anchor" className="scroll-mt-24">
            <PromiseCard shipment={shipment} landed={landed} />
          </div>
          <PulsePanel shipment={shipment} landed={landed} />
        </div>
      </div>
    </div>
  );
}

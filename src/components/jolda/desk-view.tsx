"use client";
/**
 * Стол: путь решения, герой-полка, полоса цены, погода, композер, развилка,
 * маршруты, кроссовер, префлайт, «спросите сначала», решение, обещание,
 * пульс, что-если. Мобильная: полка первой.
 */
import * as React from "react";
import { computeLanded } from "@/engine";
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

export function DeskView() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const shipment = useJolda((s) => s.shipment);
  const whatIf = useJolda((s) => s.whatIf);

  const landed = React.useMemo(
    () => computeLanded(shipment, whatIfOverrides(whatIf)),
    [shipment, whatIf],
  );
  const winner = landed.quotes.find((q) => q.isWinner) ?? landed.quotes[0];
  const perUnit = landed.catalogRow.unitKind === "kg" ? c.routes.perKg : c.routes.perPiece;
  const overrides = whatIfOverrides(whatIf);

  return (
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

        {/* Герой */}
        <div id="shelf-hero" className="mb-4 bg-ink text-paper rounded-jolda p-5 relative overflow-hidden scroll-mt-20">
          <div
            aria-hidden
            className="absolute inset-0 opacity-[0.05]"
            style={{
              backgroundImage:
                "radial-gradient(circle at 85% 15%, #E0A106 0%, transparent 45%)",
            }}
          />
          <p className="text-[11px] uppercase tracking-[0.14em] text-paper/70">
            {landed.catalogRow.nameRu} · {shipment.pieces.toLocaleString("ru-RU")}{" "}
            {landed.catalogRow.unitKind === "kg" ? "кг" : "шт"} · {c.brand} · {c.city}
          </p>
          <div className="flex flex-wrap items-end gap-x-4 gap-y-2 mt-2">
            <div>
              <span
                className="shelf-price text-[clamp(2.8rem,11vw,4.6rem)] text-paper"
                aria-label={`Полка за единицу: ${formatKzt(winner.shelfCostPerUnit)}`}
              >
                {winner.shelfCostPerUnit.toLocaleString("ru-RU")}
              </span>
              <span className="text-base font-semibold text-paper/70 ml-1.5">{perUnit}</span>
            </div>
            <div className="pb-2">
              <VerdictBadge verdict={winner.verdict} label={c.verdicts[winner.verdict]} />
              <p className="text-[11px] text-paper/70 mt-1.5 max-w-56 leading-snug">
                {c.routes.suggested}: {formatKzt(winner.suggestedPrice)} · {c.routes.freight}:{" "}
                {formatKzt(winner.freightKzt)}
              </p>
            </div>
          </div>
          <p className="text-xs text-paper/70 mt-2 leading-relaxed">{winner.riskSentenceRu}</p>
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
  );
}

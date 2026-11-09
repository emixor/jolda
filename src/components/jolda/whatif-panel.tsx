"use client";
/**
 * Что-если: живые слайдеры против движка. Полка пересчитывается мгновенно.
 * Точка безубыточности: при каком EXT партия начинает продаваться —
 * бинарный поиск по самому движку, не по формуле-копии.
 */
import * as React from "react";
import { computeLanded, getStory } from "@/engine";
import type { Shipment } from "@/engine/types";
import { useJolda, whatIfOverrides } from "@/lib/store";
import { getCopy } from "@/copy";
import { SectionTitle } from "./bits";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { RotateCcw } from "lucide-react";

/** Максимальная цена за штуку (в валюте товара), при которой победитель ещё ПРОДАЁТСЯ. */
export function findBreakevenUnitPrice(
  shipment: Shipment,
): number | null {
  const story = getStory(shipment.storyId ?? "");
  if (!story) return null;
  const base = story.fixture;
  const make = (unitPrice: number): Shipment => ({
    ...shipment,
    goodsValue: Math.round(unitPrice * (base.currency === "UZS" ? shipment.chargeableKg : shipment.pieces) * 100) / 100,
    unitPrice,
  });

  let lo = 1;
  let hi = Math.max(base.unitPrice ?? 45, 45) * 2;
  const sells = (s: Shipment) => {
    const landed = computeLanded(s);
    const winner = landed.quotes.find((q) => q.isWinner);
    return winner != null && (winner.verdict === "SELLS" || winner.verdict === "TIGHT");
  };
  if (sells(make(hi))) return null; // и так продаётся
  if (!sells(make(lo))) return null; // не продаётся даже даром — вердикт не про цену
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (sells(make(mid))) lo = mid;
    else hi = mid;
  }
  return Math.round(lo * 100) / 100;
}

export function WhatIfPanel({ shipment }: { shipment: Shipment }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const whatIf = useJolda((s) => s.whatIf);
  const setWhatIf = useJolda((s) => s.setWhatIf);
  const resetWhatIf = useJolda((s) => s.resetWhatIf);
  const patchShipment = useJolda((s) => s.patchShipment);
  const story = getStory(shipment.storyId ?? "");

  const breakeven = React.useMemo(() => findBreakevenUnitPrice(shipment), [shipment]);
  const currencySymbol =
    shipment.currency === "CNY" ? "¥" : shipment.currency === "USD" ? "$" : shipment.currency === "UZS" ? "сум" : "";

  const overrides = whatIfOverrides(whatIf);
  const currentUsd = overrides.fx?.usdKzt ?? 453;
  const currentRail = overrides.railFreightUsdPerKg ?? 1.15;

  if (!story) return null;

  return (
    <section aria-label={c.whatIf.title} className="mb-4">
      <SectionTitle
        right={
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-[11px] text-ink-soft hover:text-ink"
            onClick={resetWhatIf}
          >
            <RotateCcw className="size-3" /> {c.whatIf.reset}
          </Button>
        }
      >
        {c.whatIf.title}
      </SectionTitle>

      <div className="bg-card border border-line rounded-jolda p-4 space-y-4">
        <SliderRow
          label={`${c.whatIf.exw} (${currencySymbol})`}
          value={shipment.unitPrice ?? story.fixture.unitPrice ?? 0}
          min={Math.max(1, Math.round((story.fixture.unitPrice ?? 45) * 0.4))}
          max={Math.round((story.fixture.unitPrice ?? 45) * 1.6)}
          step={shipment.currency === "UZS" ? 100 : 0.5}
          format={(v) => String(v)}
          onChange={(v) => {
            const unit = v;
            const units = shipment.currency === "UZS" ? shipment.chargeableKg : shipment.pieces;
            patchShipment({
              unitPrice: unit,
              goodsValue: Math.round(unit * units * 100) / 100,
            });
          }}
        />
        {shipment.bazaarCeiling != null && (
          <SliderRow
            label={c.whatIf.ceiling}
            value={shipment.bazaarCeiling}
            min={Math.round(shipment.bazaarCeiling * 0.6)}
            max={Math.round(shipment.bazaarCeiling * 1.6)}
            step={50}
            format={(v) => v.toLocaleString("ru-RU")}
            onChange={(v) => patchShipment({ bazaarCeiling: v })}
          />
        )}
        <SliderRow
          label={c.whatIf.usd}
          value={currentUsd}
          min={380}
          max={520}
          step={1}
          format={(v) => v.toFixed(0)}
          onChange={(v) => setWhatIf({ ...whatIf, usdKzt: v === 453 ? null : v })}
        />
        {shipment.origin === "CN" && (
          <SliderRow
            label={c.whatIf.freight}
            value={currentRail}
            min={0.8}
            max={1.8}
            step={0.05}
            format={(v) => v.toFixed(2)}
            onChange={(v) => setWhatIf({ ...whatIf, railFreightUsdPerKg: v === 1.15 ? null : v })}
          />
        )}

        {breakeven != null && (
          <p className="text-xs font-semibold text-good border-t border-line pt-3">
            {c.whatIf.breakeven} {breakeven.toLocaleString("ru-RU")} {currencySymbol}
            <span className="font-normal text-ink-soft">
              {" "}
              — дальше полка оживает. Торг за цену имеет смысл ровно до этой черты.
            </span>
          </p>
        )}
      </div>
    </section>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between">
        <span className="text-xs text-ink-soft">{label}</span>
        <span className="text-sm font-semibold tnum">{format(value)}</span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(v) => onChange(v[0])}
        aria-label={label}
        className="py-1"
      />
    </div>
  );
}

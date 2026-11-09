"use client";
/**
 * Что-если: живые слайдеры против движка. Полка пересчитывается мгновенно.
 * Курс, ж/д фрахт, брокер, очередь на посту и терминал Достыка — все
 * допущения на виду. Точка безубыточности: при каком EXW партия ещё
 * продаётся — бинарный поиск по самому движку С ТЕКУЩИМИ «что-если».
 */
import * as React from "react";
import { computeLanded, fxFromAssumptions, getPost, getRoute, ASSUMPTIONS } from "@/engine";
import type { LandedOverrides } from "@/engine/landed";
import type { Shipment } from "@/engine/types";
import { useJolda, whatIfOverrides } from "@/lib/store";
import { getCopy } from "@/copy";
import { SectionTitle } from "./bits";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";

/** Максимальная цена за штуку (в валюте товара), при которой победитель ещё ПРОДАЁТСЯ. */
export function findBreakevenUnitPrice(
  shipment: Shipment,
  overrides?: LandedOverrides,
): number | null {
  const units = shipment.currency === "UZS" ? shipment.chargeableKg : shipment.pieces;
  const currentUnit =
    shipment.unitPrice ?? (units > 0 ? shipment.goodsValue / units : 0);
  if (units <= 0 || currentUnit <= 0) return null;
  const make = (unitPrice: number): Shipment => ({
    ...shipment,
    goodsValue: Math.round(unitPrice * units * 100) / 100,
    unitPrice,
  });

  let lo = Math.max(0.01, currentUnit * 0.3);
  let hi = currentUnit * 2;
  const sells = (s: Shipment) => {
    const landed = computeLanded(s, overrides);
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

  const overrides = whatIfOverrides(whatIf);
  const breakeven = React.useMemo(
    () => findBreakevenUnitPrice(shipment, overrides),
    [shipment, whatIf],
  );
  const currencySymbol =
    shipment.currency === "CNY" ? "¥" : shipment.currency === "USD" ? "$" : shipment.currency === "UZS" ? "сум" : "";

  // Дефолты слайдеров — из тех же данных, что и движок: курс-допущение,
  // тариф маршрута, вилка терминала, брокер, окно очереди поста. Меняется
  // данные — меняется ползунок; расползания литералов нет.
  const FX = fxFromAssumptions();
  const railRoute = getRoute("cn-rail");
  const terminalDefault = railRoute.terminal.kind === "range" ? railRoute.terminal.maxUsd ?? 235 : 235;
  const railFreightDefault = railRoute.freight.usdPerKg ?? 1.15;
  const brokerDefault = ASSUMPTIONS.brokerFeeKzt;
  const postDefaultHigh =
    shipment.origin === "UZ"
      ? (getPost(shipment.uzPostId ?? "konysbayeva")?.queueHoursRange?.[1] ?? 72)
      : null;

  const currentUsd = whatIf.usdKzt ?? FX.usdKzt;
  const currentRail = whatIf.railFreightUsdPerKg ?? railFreightDefault;
  const currentBroker = whatIf.brokerFeeKzt ?? brokerDefault;
  const currentTerminal = whatIf.railTerminalUsd ?? terminalDefault;
  const currentQueue = whatIf.queueHoursHigh ?? postDefaultHigh;

  const editedCount = Object.values(whatIf).filter((v) => v != null).length;

  return (
    <section aria-label={c.whatIf.title} className="mb-6">
      <SectionTitle
        right={
          <div className="flex items-center gap-2">
            {editedCount > 0 && (
              <span className="stamp !text-[10px] !py-0.5" title={c.whatIf.hintNote}>
                {editedCount}
              </span>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-9 px-2.5 text-[13px] text-ink-soft hover:text-ink"
              onClick={resetWhatIf}
            >
              <RotateCcw className="size-3.5" /> {c.whatIf.reset}
            </Button>
          </div>
        }
      >
        {c.whatIf.title}
      </SectionTitle>

      <div className="bg-card border border-line rounded-jolda p-4 sm:p-5 space-y-4">
        <SliderRow
          label={`${c.whatIf.exw} (${currencySymbol})`}
          value={shipment.unitPrice ?? 0}
          min={Math.max(1, Math.round((shipment.unitPrice ?? 45) * 0.4))}
          max={Math.round((shipment.unitPrice ?? 45) * 1.6)}
          step={shipment.currency === "UZS" ? 100 : 0.5}
          format={(v) => String(v)}
          onChange={(v) => {
            const units = shipment.currency === "UZS" ? shipment.chargeableKg : shipment.pieces;
            patchShipment({
              unitPrice: v,
              goodsValue: Math.round(v * units * 100) / 100,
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
          edited={whatIf.usdKzt != null}
          onChange={(v) => setWhatIf({ ...whatIf, usdKzt: v === FX.usdKzt ? null : v })}
        />
        {shipment.origin === "CN" && (
          <>
            <SliderRow
              label={c.whatIf.freight}
              value={currentRail}
              min={0.8}
              max={1.8}
              step={0.05}
              format={(v) => v.toFixed(2)}
              edited={whatIf.railFreightUsdPerKg != null}
              onChange={(v) => setWhatIf({ ...whatIf, railFreightUsdPerKg: v === railFreightDefault ? null : v })}
            />
            <SliderRow
              label={c.whatIf.terminal}
              value={currentTerminal}
              min={60}
              max={260}
              step={5}
              format={(v) => `$${v}`}
              edited={whatIf.railTerminalUsd != null}
              onChange={(v) => setWhatIf({ ...whatIf, railTerminalUsd: v === terminalDefault ? null : v })}
            />
          </>
        )}
        {shipment.origin === "UZ" && currentQueue != null && (
          <SliderRow
            label={c.whatIf.queue}
            value={currentQueue}
            min={6}
            max={96}
            step={6}
            format={(v) => String(v)}
            edited={whatIf.queueHoursHigh != null}
            onChange={(v) =>
              setWhatIf({ ...whatIf, queueHoursHigh: v === postDefaultHigh ? null : v })
            }
          />
        )}
        <SliderRow
          label={c.whatIf.broker}
          value={currentBroker}
          min={20000}
          max={90000}
          step={1000}
          format={(v) => v.toLocaleString("ru-RU")}
          edited={whatIf.brokerFeeKzt != null}
          onChange={(v) => setWhatIf({ ...whatIf, brokerFeeKzt: v === brokerDefault ? null : v })}
        />

        {breakeven != null && (
          <p className="text-sm font-semibold text-good border-t border-line pt-3.5 leading-snug">
            {c.whatIf.breakeven} {breakeven.toLocaleString("ru-RU")} {currencySymbol}
            <span className="font-normal text-ink-soft">{c.whatIf.breakevenNote}</span>
          </p>
        )}
        <p className="text-xs text-ink-soft border-t border-line pt-2.5 leading-snug">
          {c.whatIf.hintNote}
        </p>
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
  edited,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  edited?: boolean;
}) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] text-ink-soft flex items-center gap-1.5">
          {edited && (
            <span className="inline-block size-1.5 rounded-full bg-saffron shrink-0" aria-hidden title="изменено" />
          )}
          {label}
        </span>
        <span className={cn("text-sm font-semibold tnum", edited && "text-saffron")}>
          {format(value)}
        </span>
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

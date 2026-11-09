"use client";
/**
 * Кроссовер: при каком объёме партии ж/д оживает. Свип гоняет тот же движок
 * (без Монте-Карло ETA — полке окно не нужно), поэтому график совпадает с
 * цифрами на карточках построчно. SVG руками: без библиотек, лог-шкала X.
 */
import * as React from "react";
import { crossoverSweep } from "@/engine/crossover";
import type { LandedOverrides } from "@/engine/landed";
import type { Shipment } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { formatKzt } from "@/engine/money";
import { SectionTitle } from "./bits";
import { Button } from "@/components/ui/button";
import { Users, TrendingUp } from "lucide-react";

const W = 560;
const H = 220;
const PAD_L = 44;
const PAD_R = 12;
const PAD_T = 12;
const PAD_B = 28;

export function CrossoverPanel({
  shipment,
  overrides,
}: {
  shipment: Shipment;
  overrides?: LandedOverrides;
}) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const setView = useJolda((s) => s.setView);

  const sweep = React.useMemo(
    () => crossoverSweep(shipment, overrides),
    [shipment, overrides],
  );

  if (!sweep || sweep.series.length < 4) return null;

  const { series, exactFlipUnits, userUnits } = sweep;
  const xs = series.map((p) => Math.log10(p.units));
  const ys = series.flatMap((p) => [p.railShelfKzt, p.truckShelfKzt]);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys) * 0.985;
  const yMax = Math.max(...ys) * 1.015;

  const px = (units: number) =>
    PAD_L +
    ((Math.log10(Math.max(1, units)) - xMin) / (xMax - xMin || 1)) * (W - PAD_L - PAD_R);
  const py = (v: number) =>
    PAD_T + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - PAD_T - PAD_B);

  const path = (key: "railShelfKzt" | "truckShelfKzt") =>
    series.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.units).toFixed(1)},${py(p[key]).toFixed(1)}`).join(" ");

  // Тики X: 3-5 «круглых» значений из серии.
  const tickIdx = [0, Math.floor(series.length * 0.25), Math.floor(series.length * 0.5), Math.floor(series.length * 0.75), series.length - 1];
  const ticks = [...new Set(tickIdx.map((i) => series[i].units))].filter(Boolean);
  // Тики Y: 3 значения.
  const yTicks = [yMin, (yMin + yMax) / 2, yMax];

  const userPoint = series.find((p) => p.units === userUnits);

  return (
    <section aria-label={c.crossover.title} className="mb-4">
      <div className="bg-card border border-line rounded-jolda p-4">
        <SectionTitle className="mb-2">
          <span className="flex items-center gap-2">
            <TrendingUp className="size-4" aria-hidden /> {c.crossover.title}
          </span>
        </SectionTitle>
        <p className="text-[11px] text-ink-soft leading-relaxed mb-3">{c.crossover.note}</p>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto"
          role="img"
          aria-label={`График полки ж/д и авто по размеру партии. ${sweep.sentenceRu}`}
        >
          {/* Сетка Y */}
          {yTicks.map((v, i) => (
            <g key={i}>
              <line x1={PAD_L} x2={W - PAD_R} y1={py(v)} y2={py(v)} className="stroke-line" strokeWidth="1" strokeDasharray="2 4" />
              <text x={PAD_L - 6} y={py(v) + 3.5} textAnchor="end" className="fill-ink-soft tnum" fontSize="10">
                {Math.round(v).toLocaleString("ru-RU")}
              </text>
            </g>
          ))}
          {/* Тики X */}
          {ticks.map((u) => (
            <text key={u} x={px(u)} y={H - 8} textAnchor="middle" className="fill-ink-soft tnum" fontSize="10">
              {u.toLocaleString("ru-RU")}
            </text>
          ))}

          {/* Линии полок */}
          <path d={path("truckShelfKzt")} fill="none" className="stroke-ink-soft" strokeWidth="2" />
          <path d={path("railShelfKzt")} fill="none" className="stroke-saffron" strokeWidth="2.5" />

          {/* Точка кроссовера */}
          {exactFlipUnits != null && userPoint && (
            <g>
              <line
                x1={px(exactFlipUnits)}
                x2={px(exactFlipUnits)}
                y1={PAD_T}
                y2={H - PAD_B}
                className="stroke-ink"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <circle
                cx={px(exactFlipUnits)}
                cy={py(series.find((p) => p.units >= exactFlipUnits)?.railShelfKzt ?? userPoint.railShelfKzt)}
                r="4"
                className="fill-ink"
              />
            </g>
          )}

          {/* Маркер партии пользователя */}
          {userPoint && (
            <g>
              <line x1={px(userUnits)} x2={px(userUnits)} y1={PAD_T} y2={H - PAD_B} className="stroke-saffron" strokeWidth="1.5" />
              <circle cx={px(userUnits)} cy={py(userPoint.truckShelfKzt)} r="4" className="fill-paper stroke-ink-soft" strokeWidth="2" />
              <circle cx={px(userUnits)} cy={py(userPoint.railShelfKzt)} r="4" className="fill-paper stroke-saffron" strokeWidth="2" />
            </g>
          )}
        </svg>

        {/* Легенда + приговор */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-2 text-[11px]">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-0.5 bg-saffron rounded" aria-hidden />
            {c.crossover.railLine}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-0.5 bg-ink-soft rounded" aria-hidden />
            {c.crossover.truckLine}
          </span>
          <span className="flex items-center gap-1.5 text-ink-soft">
            <span className="inline-block w-0.5 h-3 bg-saffron rounded" aria-hidden />
            {c.crossover.yourBatch}: {userUnits.toLocaleString("ru-RU")}
          </span>
        </div>

        <p className="text-sm font-semibold mt-2.5 leading-snug">
          {exactFlipUnits != null ? (
            <>
              {c.crossover.flipPoint}{" "}
              <span className="tnum">{exactFlipUnits.toLocaleString("ru-RU")}</span>{" "}
              {c.crossover.units}
              {userUnits < exactFlipUnits ? (
                <span className="text-ink-soft font-normal">
                  {" "}
                  — полка ж/д на вашей партии: {formatKzt(sweep.userRailShelfKzt)} против{" "}
                  {formatKzt(sweep.userTruckShelfKzt)} у авто.
                </span>
              ) : null}
            </>
          ) : (
            sweep.sentenceRu
          )}
        </p>

        {exactFlipUnits != null && userUnits < exactFlipUnits && (
          <Button
            variant="outline"
            size="sm"
            className="mt-2.5 h-8 border-line bg-transparent hover:bg-accent"
            onClick={() => setView("pool")}
          >
            <Users className="size-3.5" /> {c.crossover.openPool}
          </Button>
        )}
      </div>
    </section>
  );
}

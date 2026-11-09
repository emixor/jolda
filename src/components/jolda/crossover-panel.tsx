"use client";
/**
 * Кроссовер: при каком объёме партии ж/д оживает. Свип гоняет тот же движок
 * (без Монте-Карло ETA — полке окно не нужно), поэтому график совпадает с
 * цифрами на карточках построчно. SVG руками: без библиотек, лог-шкала X.
 *
 * График объясняет себя сам: подписи осей, легенда, маркер партии и
 * точка кроссовера — с числами, без легенд-угадайок.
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
const H = 250;
const PAD_L = 52;
const PAD_R = 16;
const PAD_T = 30;
const PAD_B = 42;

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
  const flipPoint = exactFlipUnits != null ? series.find((p) => p.units >= exactFlipUnits) : undefined;
  const userLeftOfFlip = exactFlipUnits != null && userUnits < exactFlipUnits;

  // Подписи маркеров не должны вылезать за края — прижимаем к рамке.
  const labelX = (x: number, textW: number) => Math.max(PAD_L + textW / 2, Math.min(W - PAD_R - textW / 2, x));

  return (
    <section aria-label={c.crossover.title} className="mb-6">
      <div className="bg-card border border-line rounded-jolda p-4 sm:p-5">
        <SectionTitle className="!mb-2">
          <span className="flex items-center gap-2">
            <TrendingUp className="size-4.5" aria-hidden /> {c.crossover.title}
          </span>
        </SectionTitle>
        <p className="text-[13px] text-ink-soft leading-relaxed mb-3">{c.crossover.note}</p>

        {/* Легенда до графика — цвет + слово + пояснение */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mb-2 text-[13px]">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-[3px] bg-saffron rounded" aria-hidden />
            {c.crossover.railLine}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-[3px] bg-ink-soft rounded" aria-hidden />
            {c.crossover.truckLine}
          </span>
          <span className="flex items-center gap-1.5 text-ink-soft">
            <span className="inline-block w-[3px] h-3.5 bg-saffron rounded" aria-hidden />
            {c.crossover.yourBatch}: {userUnits.toLocaleString("ru-RU")}
          </span>
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto"
          role="img"
          aria-label={`График полки ж/д и авто по размеру партии. ${sweep.sentenceRu}`}
        >
          {/* Оси */}
          <line x1={PAD_L} x2={PAD_L} y1={PAD_T - 6} y2={H - PAD_B} className="stroke-ink-soft/50" strokeWidth="1" />
          <line x1={PAD_L} x2={W - PAD_R} y1={H - PAD_B} y2={H - PAD_B} className="stroke-ink-soft/50" strokeWidth="1" />

          {/* Подписи осей */}
          <text x={10} y={PAD_T + 2} className="fill-ink-soft" fontSize="10.5" transform={`rotate(-90 10 ${PAD_T + 2})`} textAnchor="end">
            {c.crossover.axisY}
          </text>
          <text x={W - PAD_R} y={H - 6} textAnchor="end" className="fill-ink-soft" fontSize="10.5">
            {c.crossover.axisX}
          </text>

          {/* Сетка Y + значения */}
          {yTicks.map((v, i) => (
            <g key={i}>
              <line x1={PAD_L} x2={W - PAD_R} y1={py(v)} y2={py(v)} className="stroke-line" strokeWidth="1" strokeDasharray="2 4" />
              <text x={PAD_L - 7} y={py(v) + 3.5} textAnchor="end" className="fill-ink-soft tnum" fontSize="10.5">
                {Math.round(v).toLocaleString("ru-RU")}
              </text>
            </g>
          ))}
          {/* Тики X */}
          {ticks.map((u) => (
            <text key={u} x={px(u)} y={H - PAD_B + 15} textAnchor="middle" className="fill-ink-soft tnum" fontSize="10.5">
              {u.toLocaleString("ru-RU")}
            </text>
          ))}

          {/* Линии полок */}
          <path d={path("truckShelfKzt")} fill="none" className="stroke-ink-soft" strokeWidth="2" />
          <path d={path("railShelfKzt")} fill="none" className="stroke-saffron" strokeWidth="2.5" />

          {/* Точка кроссовера — пунктир, круг и подпись со значением */}
          {exactFlipUnits != null && flipPoint && (
            <g>
              <line
                x1={px(exactFlipUnits)}
                x2={px(exactFlipUnits)}
                y1={PAD_T - 6}
                y2={H - PAD_B}
                className="stroke-ink"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <circle
                cx={px(exactFlipUnits)}
                cy={py(flipPoint.railShelfKzt)}
                r="4.5"
                className="fill-ink"
              />
              <text
                x={labelX(px(exactFlipUnits), 120)}
                y={PAD_T - 8}
                textAnchor="middle"
                className="fill-ink font-semibold tnum"
                fontSize="11"
              >
                {c.crossover.flipLabel} · {exactFlipUnits.toLocaleString("ru-RU")} {c.crossover.units}
              </text>
            </g>
          )}

          {/* Маркер партии пользователя */}
          {userPoint && (
            <g>
              <line x1={px(userUnits)} x2={px(userUnits)} y1={PAD_T - 6} y2={H - PAD_B} className="stroke-saffron" strokeWidth="1.5" />
              <circle cx={px(userUnits)} cy={py(userPoint.truckShelfKzt)} r="4.5" className="fill-paper stroke-ink-soft" strokeWidth="2" />
              <circle cx={px(userUnits)} cy={py(userPoint.railShelfKzt)} r="4.5" className="fill-paper stroke-saffron" strokeWidth="2" />
            </g>
          )}
        </svg>

        {/* Приговор */}
        <p className="text-sm font-semibold mt-3 leading-snug">
          {exactFlipUnits != null ? (
            <>
              {c.crossover.flipPoint}{" "}
              <span className="tnum">{exactFlipUnits.toLocaleString("ru-RU")}</span>{" "}
              {c.crossover.units}
              {userLeftOfFlip && userPoint ? (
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

        {userLeftOfFlip && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3 h-10 border-line bg-transparent hover:bg-accent"
            onClick={() => setView("pool")}
          >
            <Users className="size-4" /> {c.crossover.openPool}
          </Button>
        )}
      </div>
    </section>
  );
}

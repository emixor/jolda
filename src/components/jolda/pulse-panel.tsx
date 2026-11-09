"use client";
/**
 * Пульс: что требует внимания прямо сейчас. Правила, не «ИИ-предсказания».
 * Что случилось · почему важно · что делать.
 */
import * as React from "react";
import { computePreflight } from "@/engine";
import type { LandedResult, Shipment } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { SectionTitle } from "./bits";
import { cn } from "@/lib/utils";
import { Bell } from "lucide-react";

interface PulseItem {
  level: "critical" | "attention" | "info";
  whatRu: string;
  whyRu: string;
  nextRu: string;
}

export function PulsePanel({
  shipment,
  landed,
}: {
  shipment: Shipment;
  landed: LandedResult;
}) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const checks = useJolda((s) => s.preflightChecks);
  const setView = useJolda((s) => s.setView);

  const items = React.useMemo<PulseItem[]>(() => {
    const out: PulseItem[] = [];
    const preflight = computePreflight(shipment);

    for (const item of preflight.items) {
      const st = checks[item.code] ?? "unknown";
      if (item.severity === "blocking" && st !== "have") {
        out.push({
          level: "critical",
          whatRu: `${item.labelRu} — ${st === "none" ? "нет" : "не знаю"}`,
          whyRu: item.hintRu,
          nextRu: "Соберите документ до выезда. «Не знаю» — тоже риск.",
        });
      } else if (item.severity === "warning" && st === "none") {
        out.push({
          level: "attention",
          whatRu: item.labelRu,
          whyRu: item.hintRu,
          nextRu: "Уточните у поставщика или брокера — дешевле сейчас, чем на границе.",
        });
      }
    }

    const winner = landed.quotes.find((q) => q.isWinner);
    if (winner && winner.verdict === "BURN") {
      out.push({
        level: "critical",
        whatRu: "Выбранный пост сжигает груз",
        whyRu: "Верхняя граница очереди больше 48 часов — скоропортящийся товар не переживёт.",
        nextRu: "Переключите пост (если есть) или переносите дату. И предупредите клиента заранее.",
      });
    }
    if (winner && (winner.verdict === "NO_SELL" || winner.verdict === "TIGHT")) {
      out.push({
        level: winner.verdict === "NO_SELL" ? "critical" : "attention",
        whatRu: `Лучшая полка — ${winner.verdict === "NO_SELL" ? "не продаётся" : "впритык"}`,
        whyRu: winner.verdictReasonRu,
        nextRu:
          "Торг за EXW, другой потолок цены, или честное «нет» клиенту. Что-если покажет точку безубыточности.",
      });
    }
    const rail = landed.quotes.find((q) => q.routeId === "cn-rail");
    if (rail && !rail.isWinner && rail.freightKzt < (winner?.freightKzt ?? Infinity)) {
      out.push({
        level: "info",
        whatRu: "Дешёвый фрахт проигрывает полке",
        whyRu: `Ж/д фрахт дешевле (${rail.freightKzt.toLocaleString("ru-RU")} ₸), но терминальная вилка и налоги делают полку дороже.`,
        nextRu: "Смотрите водопад ж/д карточки — строка «терминальная лотерея».",
      });
    }

    return out;
  }, [shipment, landed, checks]);

  const critical = items.filter((i) => i.level === "critical").length;

  return (
    <section aria-label={c.pulse.title} className="mb-4">
      <SectionTitle
        right={
          critical > 0 ? (
            <span className="text-xs font-semibold text-risk tnum">
              критичных: {critical}
            </span>
          ) : undefined
        }
      >
        {c.pulse.title}
      </SectionTitle>
      {items.length === 0 ? (
        <p className="text-xs text-good bg-good-soft border border-good/40 rounded-jolda px-3 py-2.5 flex items-center gap-2">
          <Bell className="size-3.5" /> {c.pulse.nothing}
        </p>
      ) : (
        <ul className="space-y-2">
          {items.slice(0, 6).map((item, i) => (
            <li
              key={i}
              className={cn(
                "bg-card border rounded-jolda px-3 py-2.5 rise-in",
                item.level === "critical"
                  ? "border-risk/60"
                  : item.level === "attention"
                    ? "border-saffron/60"
                    : "border-line",
              )}
            >
              <p className="text-[13px] font-semibold leading-snug">{item.whatRu}</p>
              <p className="text-[11px] text-ink-soft mt-0.5 leading-snug">{item.whyRu}</p>
              <p className="text-[11px] mt-1 leading-snug">
                <span className="font-semibold">Что делать:</span> {item.nextRu}
              </p>
            </li>
          ))}
        </ul>
      )}
      {items.length > 6 && (
        <button
          type="button"
          className="mt-1.5 text-[11px] text-ink-soft underline decoration-dotted"
          onClick={() => setView("method")}
        >
          Остальное — в методе и префлайте.
        </button>
      )}
    </section>
  );
}

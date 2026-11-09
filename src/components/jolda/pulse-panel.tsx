"use client";
/**
 * Пульс: что требует внимания прямо сейчас. Правила, не «ИИ-предсказания».
 * Что случилось · почему важно · что делать. Повторы режем: одна проблема —
 * одна карточка, максимум 6; остальное — в методе и префлайте.
 */
import * as React from "react";
import { computePreflight } from "@/engine";
import type { LandedResult, Shipment } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { SectionTitle } from "./bits";
import { cn } from "@/lib/utils";
import { Bell, CircleAlert, TriangleAlert, Info } from "lucide-react";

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
          whatRu: `${item.labelRu} — ${st === "none" ? c.preflight.none : c.preflight.unknown}`,
          whyRu: item.hintRu,
          nextRu: c.pulse.items.docNext,
        });
      } else if (item.severity === "warning" && st === "none") {
        out.push({
          level: "attention",
          whatRu: item.labelRu,
          whyRu: item.hintRu,
          nextRu: c.pulse.items.warnNext,
        });
      }
    }

    const winner = landed.quotes.find((q) => q.isWinner);
    if (winner && winner.verdict === "BURN") {
      out.push({
        level: "critical",
        whatRu: c.pulse.items.burn,
        whyRu: c.pulse.items.burnWhy,
        nextRu: c.pulse.items.burnNext,
      });
    }
    if (winner && (winner.verdict === "NO_SELL" || winner.verdict === "TIGHT")) {
      out.push({
        level: winner.verdict === "NO_SELL" ? "critical" : "attention",
        whatRu: winner.verdict === "NO_SELL" ? c.pulse.items.noSell : c.pulse.items.tight,
        whyRu: winner.verdictReasonRu,
        nextRu: c.pulse.items.econNext,
      });
    }
    const rail = landed.quotes.find((q) => q.routeId === "cn-rail");
    if (rail && !rail.isWinner && rail.freightKzt < (winner?.freightKzt ?? Infinity)) {
      out.push({
        level: "info",
        whatRu: c.pulse.items.cheapFreight,
        whyRu: c.pulse.items.cheapFreightWhy.replace(
          "{freight}",
          rail.freightKzt.toLocaleString("ru-RU"),
        ),
        nextRu: c.pulse.items.cheapFreightNext,
      });
    }

    return out;
  }, [shipment, landed, checks, c]);

  const critical = items.filter((i) => i.level === "critical").length;

  const LEVEL_ICON = {
    critical: <CircleAlert className="size-4 text-risk" aria-hidden />,
    attention: <TriangleAlert className="size-4 text-saffron" aria-hidden />,
    info: <Info className="size-4 text-ink-soft" aria-hidden />,
  };

  return (
    <section aria-label={c.pulse.title} className="mb-6">
      <SectionTitle
        right={
          critical > 0 ? (
            <span className="text-[13px] font-semibold text-risk tnum">
              {c.pulse.critical}: {critical}
            </span>
          ) : undefined
        }
      >
        {c.pulse.title}
      </SectionTitle>
      {items.length === 0 ? (
        <p className="text-sm text-good bg-good-soft border border-good/40 rounded-jolda px-3.5 py-3 flex items-center gap-2">
          <Bell className="size-4" /> {c.pulse.nothing}
        </p>
      ) : (
        <ul className="space-y-2">
          {items.slice(0, 6).map((item, i) => (
            <li
              key={i}
              className={cn(
                "bg-card border rounded-jolda px-3.5 py-3 rise-in",
                item.level === "critical"
                  ? "border-risk/60"
                  : item.level === "attention"
                    ? "border-saffron/60"
                    : "border-line",
              )}
            >
              <p className="text-sm font-semibold leading-snug flex items-start gap-2">
                {LEVEL_ICON[item.level]}
                <span>{item.whatRu}</span>
              </p>
              <p className="text-[13px] text-ink-soft mt-1 leading-snug">{item.whyRu}</p>
              <p className="text-[13px] mt-1.5 leading-snug">
                <span className="font-semibold">{c.pulse.whatNext}:</span> {item.nextRu}
              </p>
            </li>
          ))}
        </ul>
      )}
      {items.length > 6 && (
        <button
          type="button"
          className="mt-2 text-[13px] text-ink-soft underline decoration-dotted hover:text-ink"
          onClick={() => setView("method")}
        >
          {c.pulse.moreNote}
        </button>
      )}
    </section>
  );
}

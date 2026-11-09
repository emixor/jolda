"use client";
/**
 * Четыре шага пути решения — карта кейса на одном экране: сообщение →
 * документы → коридор и полка → обещание и вскрытие. Прокручивает к секциям.
 * Состояния честные: бейдж шага «Документы» — из живого префлайта,
 * никаких выдуманных «завершено».
 */
import * as React from "react";
import { computePreflight } from "@/engine";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { cn } from "@/lib/utils";
import { ChevronRight } from "lucide-react";

const ANCHORS = ["supplier-msg", "preflight-panel", "routes-anchor", "promise-anchor"];

export function StepsStrip() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const view = useJolda((s) => s.view);
  const setView = useJolda((s) => s.setView);
  const shipment = useJolda((s) => s.shipment);
  const checks = useJolda((s) => s.preflightChecks);

  // Реальное состояние шага 2: сколько блокирующих документов без «есть».
  const blockingLeft = React.useMemo(() => {
    const preflight = computePreflight(shipment);
    return preflight.items.filter(
      (i) => i.severity === "blocking" && (checks[i.code] ?? "unknown") !== "have",
    ).length;
  }, [shipment, checks]);

  const goTo = (i: number) => {
    if (view !== "desk") setView("desk");
    // Ждём кадр, чтобы Стол успел смонтироваться после переключения вкладки.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.getElementById(ANCHORS[i])?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  };

  return (
    <nav
      aria-label={c.steps.title}
      className="mb-6 border border-line rounded-jolda bg-card px-3 py-3 sm:px-4"
    >
      <p className="kicker mb-2.5">{c.steps.title}</p>
      <ol className="flex flex-wrap items-stretch gap-1.5">
        {c.steps.items.map((item, i) => (
          <li key={item} className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => goTo(i)}
              className={cn(
                "group flex items-center gap-2 min-h-10 px-2.5 sm:px-3 rounded-lg border border-line",
                "hover:border-ink hover:bg-accent transition-colors text-left min-w-0",
              )}
            >
              <span
                className="size-6 rounded-full bg-ink text-paper text-xs font-bold flex items-center justify-center tnum shrink-0"
                aria-hidden
              >
                {i + 1}
              </span>
              <span className="text-[13px] font-medium leading-tight">{item}</span>
              {i === 1 && blockingLeft > 0 && (
                <span
                  className="ml-0.5 min-w-5 h-5 px-1 rounded-full bg-risk text-white text-[11px] font-bold flex items-center justify-center tnum shrink-0"
                  title={c.preflight.redsLeft}
                >
                  {blockingLeft}
                </span>
              )}
            </button>
            {i < c.steps.items.length - 1 && (
              <ChevronRight
                className="size-3.5 text-ink-soft/60 shrink-0 hidden sm:block"
                aria-hidden
              />
            )}
          </li>
        ))}
      </ol>
      <p className="mt-2.5 text-xs text-ink-soft">{c.steps.note}</p>
    </nav>
  );
}

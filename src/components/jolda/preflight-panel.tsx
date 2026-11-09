"use client";
/**
 * Префлайт: чек-лист документов со статусами есть/нет/не знаю.
 * «Не знаю» — риск, не зачёт. Прогресс — сколько красных осталось.
 */
import * as React from "react";
import { computePreflight } from "@/engine";
import type { Shipment } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { SectionTitle } from "./bits";
import { cn } from "@/lib/utils";
import { CircleAlert, CircleCheck, CircleDashed } from "lucide-react";

type CheckState = "have" | "none" | "unknown";

export function PreflightPanel({ shipment }: { shipment: Shipment }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const checks = useJolda((s) => s.preflightChecks);
  const setCheck = useJolda((s) => s.setPreflightCheck);

  const preflight = React.useMemo(() => computePreflight(shipment), [shipment]);

  const stateOf = (code: string): CheckState => checks[code] ?? "unknown";
  const reds = preflight.items.filter(
    (i) => i.severity === "blocking" && stateOf(i.code) !== "have",
  ).length;

  return (
    <section aria-label={c.preflight.title} className="mb-4">
      <SectionTitle
        right={
          <span
            className={cn(
              "text-xs font-semibold tnum",
              reds > 0 ? "text-risk" : "text-good",
            )}
          >
            {c.preflight.redsLeft}: {reds}
          </span>
        }
      >
        {c.preflight.title}
      </SectionTitle>

      <ul className="bg-card border border-line rounded-jolda divide-y divide-line">
        {preflight.items.map((item) => {
          const st = stateOf(item.code);
          return (
            <li key={item.code} className="px-3 py-2.5">
              <div className="flex items-start gap-2.5">
                <span
                  className={cn(
                    "shrink-0 mt-0.5",
                    item.severity === "blocking" ? "text-risk" : item.severity === "warning" ? "text-saffron" : "text-ink-soft",
                  )}
                >
                  {item.severity === "blocking" ? (
                    <CircleAlert className="size-4" />
                  ) : (
                    <CircleDashed className="size-4" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] leading-snug font-medium">{item.labelRu}</p>
                  <p className="text-[11px] text-ink-soft mt-0.5 leading-snug">{item.hintRu}</p>
                </div>
                <div
                  className="flex border border-line rounded-md overflow-hidden shrink-0 h-7"
                  role="group"
                  aria-label={`Статус: ${item.labelRu}`}
                >
                  {(["have", "unknown", "none"] as CheckState[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setCheck(item.code, s)}
                      className={cn(
                        "px-2 text-[10px] font-semibold transition-colors",
                        st === s
                          ? s === "have"
                            ? "bg-good text-white"
                            : s === "none"
                              ? "bg-risk text-white"
                              : "bg-ink text-paper"
                          : "hover:bg-accent text-ink-soft",
                      )}
                      aria-pressed={st === s}
                    >
                      {s === "have" ? c.preflight.have : s === "none" ? c.preflight.none : c.preflight.unknown}
                    </button>
                  ))}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[11px] text-ink-soft">
        {c.preflight.unknownCounts} <CircleCheck className="inline size-3 text-good" /> — цель.
      </p>
    </section>
  );
}

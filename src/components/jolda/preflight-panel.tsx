"use client";
/**
 * Префлайт: чек-лист документов со статусами есть/нет/не знаю.
 * «Не знаю» — риск, не зачёт. Прогресс — сколько красных осталось.
 * Статус — слово + заливка, не только цвет.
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
    <section aria-label={c.preflight.title} className="mb-6">
      <SectionTitle
        right={
          <span
            className={cn(
              "text-[13px] font-semibold tnum",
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
            <li key={item.code} className="px-3.5 py-3">
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    "shrink-0 mt-0.5",
                    item.severity === "blocking"
                      ? "text-risk"
                      : item.severity === "warning"
                        ? "text-saffron"
                        : "text-ink-soft",
                  )}
                >
                  {item.severity === "blocking" ? (
                    <CircleAlert className="size-[18px]" />
                  ) : (
                    <CircleDashed className="size-[18px]" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-snug font-medium">{item.labelRu}</p>
                  <p className="text-xs text-ink-soft mt-0.5 leading-snug">{item.hintRu}</p>
                </div>
                <div
                  className="flex border border-line rounded-md overflow-hidden shrink-0 h-9"
                  role="group"
                  aria-label={`${c.preflight.title}: ${item.labelRu}`}
                >
                  {(["have", "unknown", "none"] as CheckState[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setCheck(item.code, s)}
                      className={cn(
                        "px-2.5 text-xs font-semibold transition-colors",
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
                      {s === "have"
                        ? c.preflight.have
                        : s === "none"
                          ? c.preflight.none
                          : c.preflight.unknown}
                    </button>
                  ))}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-ink-soft flex items-center gap-1.5">
        <CircleCheck className="size-3.5 text-good shrink-0" aria-hidden /> {c.preflight.unknownCounts}
      </p>
    </section>
  );
}

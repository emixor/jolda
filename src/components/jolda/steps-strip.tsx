"use client";
/**
 * Четыре шага пути решения — карта кейса на одном экране: сообщение →
 * документы → коридор и полка → обещание и вскрытие. Прокручивает к секциям.
 */
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { cn } from "@/lib/utils";

const ANCHORS = ["supplier-msg", "preflight-panel", "routes-anchor", "promise-anchor"];

export function StepsStrip() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const view = useJolda((s) => s.view);
  const setView = useJolda((s) => s.setView);

  const goTo = (i: number) => {
    if (view !== "desk") setView("desk");
    // Ждём кадр, чтобы Стол успел смонтироваться после переключения вкладки.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.getElementById(ANCHORS[i])?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });
  };

  return (
    <nav
      aria-label={c.steps.title}
      className="mb-4 border border-line rounded-jolda bg-card px-3 py-2.5"
    >
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] uppercase tracking-wide text-ink-soft font-bold shrink-0">
          {c.steps.title}:
        </span>
        <ol className="flex items-center gap-1.5 flex-wrap">
          {c.steps.items.map((item, i) => (
            <li key={item} className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => goTo(i)}
                className={cn(
                  "flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-full border border-line",
                  "hover:border-ink hover:bg-accent transition-colors",
                )}
              >
                <span
                  className="size-4 rounded-full bg-ink text-paper text-[9px] font-bold flex items-center justify-center tnum"
                  aria-hidden
                >
                  {i + 1}
                </span>
                {item}
              </button>
              {i < c.steps.items.length - 1 && (
                <span className="text-ink-soft/60 text-[11px]" aria-hidden>
                  →
                </span>
              )}
            </li>
          ))}
        </ol>
      </div>
      <p className="mt-1.5 text-[10px] text-ink-soft">{c.steps.note}</p>
    </nav>
  );
}

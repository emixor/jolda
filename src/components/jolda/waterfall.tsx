"use client";
/**
 * Водопад: каждый тенге от фабрики до полки. Строки, уже сидящие в цене
 * поставщика (DAP) — серым пунктиром с «уже в цене». Ghost-строка —
 * «ложь старой таблицы» 12%. Формула — по тапу.
 */
import * as React from "react";
import { formatKzt } from "@/engine";
import type { RouteQuote } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { SourceChip, Kzt } from "./bits";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export function Waterfall({ quote }: { quote: RouteQuote }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const [openLine, setOpenLine] = React.useState<string | null>(null);

  const lines = quote.waterfall.filter((l) => l.key !== "customsValue");
  const cvLine = quote.waterfall.find((l) => l.key === "customsValue");

  return (
    <div className="text-[13px]">
      <div className="flex justify-between text-[11px] text-ink-soft mb-1.5 uppercase tracking-wide">
        <span>{c.waterfall.title}</span>
        <span>{c.waterfall.sumCheck}</span>
      </div>

      <ul className="divide-y divide-line">
        {lines.map((l) => {
          const isOpen = openLine === l.key;
          return (
            <li key={l.key} className={cn(l.includedInGoods && "included-line")}>
              <button
                type="button"
                className="w-full flex items-baseline justify-between gap-3 py-2 text-left group"
                onClick={() => setOpenLine(isOpen ? null : l.key)}
                aria-expanded={isOpen}
              >
                <span className="flex items-center gap-1 min-w-0">
                  <ChevronRight
                    className={cn(
                      "size-3 shrink-0 text-ink-soft transition-transform",
                      isOpen && "rotate-90",
                    )}
                  />
                  <span className={cn("truncate", l.includedInGoods && "text-ink-soft")}>
                    {c.waterfall.lines[l.key] ?? l.key}
                    {l.key === "duty" && <SourceChip ruleId="eaeu.apparel.from" text="§" className="ml-1" />}
                    {l.key === "fee" && <SourceChip ruleId="kz.customs.declaration_fee" text="§" className="ml-1" />}
                    {l.key === "vat" && <SourceChip ruleId="kz.vat.standard" text="§" className="ml-1" />}
                  </span>
                  {l.includedInGoods && (
                    <span className="text-[10px] whitespace-nowrap">· {c.waterfall.included}</span>
                  )}
                </span>
                <span className="flex items-baseline gap-2 shrink-0">
                  {l.rangeMinKzt != null && l.rangeMaxKzt != null && (
                    <span className="text-[11px] text-ink-soft tnum">
                      {formatKzt(l.rangeMinKzt)} –
                    </span>
                  )}
                  <span className={cn("font-semibold tnum count-in", l.includedInGoods && "text-ink-soft line-through decoration-ink-soft/60")}>
                    <Kzt value={l.amountKzt} />
                  </span>
                </span>
              </button>
              {isOpen && (
                <p className="formula pb-2.5 pl-4 rise-in">{l.formulaRu}</p>
              )}
            </li>
          );
        })}

        {/* Субтотал ТС — между страховкой и пошлиной по смыслу, показываем отдельно */}
        {cvLine && (
          <li className="bg-paper-deep/50">
            <button
              type="button"
              className="w-full flex items-baseline justify-between gap-3 py-2 text-left"
              onClick={() => setOpenLine(openLine === "cv" ? null : "cv")}
              aria-expanded={openLine === "cv"}
            >
              <span className="flex items-center gap-1 font-semibold">
                <ChevronRight
                  className={cn(
                    "size-3 shrink-0 text-ink-soft transition-transform",
                    openLine === "cv" && "rotate-90",
                  )}
                />
                {c.waterfall.lines.customsValue}
                <SourceChip ruleId="kz.vat.import_base" text="§" />
              </span>
              <span className="font-semibold tnum">
                <Kzt value={cvLine.amountKzt} />
              </span>
            </button>
            {openLine === "cv" && (
              <p className="formula pb-2.5 pl-4 rise-in">{cvLine.formulaRu}</p>
            )}
          </li>
        )}
      </ul>

      {/* Ложь старой таблицы */}
      {quote.vatGhostKzt > 0 && (
        <div className="mt-2 flex items-baseline justify-between gap-3 text-xs bg-saffron-soft/70 border border-saffron/50 rounded-jolda px-3 py-2">
          <span className="font-medium">⚠ {c.waterfall.ghost}</span>
          <span className="font-bold tnum">+<Kzt value={quote.vatGhostKzt} /></span>
        </div>
      )}

      {/* Итог и полка */}
      <div className="mt-3 pt-3 border-t-2 border-ink space-y-1.5">
        <Row label={c.waterfall.total} value={quote.totalKzt} strong />
        <Row
          label={`${c.waterfall.shelf} (${quote.units} ед.)`}
          value={quote.shelfCostPerUnit}
          strong
          accent
        />
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  strong,
  accent,
}: {
  label: string;
  value: number;
  strong?: boolean;
  accent?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className={cn(strong && "font-semibold")}>{label}</span>
      <span
        className={cn(
          "tnum",
          strong && "font-bold",
          accent && "text-base",
        )}
      >
        <Kzt value={value} />
      </span>
    </div>
  );
}

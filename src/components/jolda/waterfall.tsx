"use client";
/**
 * Водопад: каждый тенге от фабрики до полки. Строки, уже сидящие в цене
 * поставщика (DAP) — серым пунктиром с «уже в цене». Ghost-строка —
 * «ложь старой таблицы» 12%. Формула — по тапу. У каждой строки — статус
 * «правило / модель / факт» и §-провенанс, где правило есть.
 */
import * as React from "react";
import type { LineStatus, RouteQuote, WaterfallLine } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { SourceChip, Kzt } from "./bits";
import { formatKzt } from "@/engine/money";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

const STATUS_KEY: Record<LineStatus, "statusRule" | "statusModel" | "statusFixed"> = {
  rule: "statusRule",
  model: "statusModel",
  fixed: "statusFixed",
};

function StatusTag({ status }: { status: LineStatus }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  return (
    <span
      className={cn(
        "text-[9px] uppercase tracking-wide px-1 py-px rounded-sm border align-middle",
        status === "rule"
          ? "border-ink/40 text-ink"
          : status === "model"
            ? "border-dashed border-ink-soft/60 text-ink-soft"
            : "border-line text-ink-soft",
      )}
      title={status === "rule" ? "ставка из нормативного источника" : status === "model" ? "допущение модели, редактируется" : "введено пользователем"}
    >
      {c.waterfall[STATUS_KEY[status]]}
    </span>
  );
}

/** Строка водопада: кнопка-«раскрыть формулу» и §-чип — РЯДОМ, не друг в друге. */
function LineRow({
  l,
  isOpen,
  onToggle,
}: {
  l: WaterfallLine;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  return (
    <li className={cn(l.includedInGoods && "included-line", l.key === "customsValue" && "bg-paper-deep/50 -mx-1 px-1 rounded-sm")}>
      <div className="flex items-start justify-between gap-3 py-2">
        <div className="flex items-center gap-1 min-w-0 flex-1">
          <button
            type="button"
            className={cn(
              "flex items-center gap-1 min-w-0 text-left group",
              l.key === "customsValue" && "font-semibold",
            )}
            onClick={onToggle}
            aria-expanded={isOpen}
          >
            <ChevronRight
              className={cn(
                "size-3 shrink-0 text-ink-soft transition-transform",
                isOpen && "rotate-90",
              )}
            />
            <span className={cn("truncate", l.includedInGoods && "text-ink-soft")}>
              {c.waterfall.lines[l.key] ?? l.key}
            </span>
          </button>
          <StatusTag status={l.status} />
          {l.ruleId && <SourceChip ruleId={l.ruleId} text="§" className="shrink-0" />}
          {l.includedInGoods && (
            <span className="text-[10px] whitespace-nowrap text-ink-soft">
              · {c.waterfall.included}
            </span>
          )}
        </div>
        <span className="flex items-baseline gap-2 shrink-0">
          {l.rangeMinKzt != null && l.rangeMaxKzt != null && (
            <span className="text-[11px] text-ink-soft tnum">
              {formatKzt(l.rangeMinKzt)} –
            </span>
          )}
          <span
            className={cn(
              "font-semibold tnum count-in",
              l.includedInGoods && "text-ink-soft line-through decoration-ink-soft/60",
            )}
          >
            <Kzt value={l.amountKzt} />
          </span>
        </span>
      </div>
      {isOpen && (
        <div className="pb-2.5 pl-4 rise-in">
          <p className="formula">{l.formulaRu}</p>
          {l.fairKzt != null && (
            <p className="mt-1.5 text-[11px] text-ink-soft">
              {c.waterfall.fairShare}: <span className="tnum font-semibold text-ink">{formatKzt(l.fairKzt)}</span>
            </p>
          )}
        </div>
      )}
    </li>
  );
}

export function Waterfall({ quote }: { quote: RouteQuote }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const [openLine, setOpenLine] = React.useState<string | null>(null);

  // Строки идут в порядке водопада: ТС — субтотал между страховкой и пошлиной,
  // на своём месте, а не в конце.
  const lines = quote.waterfall;

  return (
    <div className="text-[13px]">
      <div className="flex justify-between text-[11px] text-ink-soft mb-1.5 uppercase tracking-wide">
        <span>{c.waterfall.title}</span>
        <span>{c.waterfall.sumCheck}</span>
      </div>

      <ul className="divide-y divide-line">
        {lines.map((l) => (
          <LineRow
            key={l.key}
            l={l}
            isOpen={openLine === l.key}
            onToggle={() => setOpenLine(openLine === l.key ? null : l.key)}
          />
        ))}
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

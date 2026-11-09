"use client";
/**
 * Общие мелочи JOLDA: деньги, бейджи вердиктов, чип источника с провенансом.
 */
import * as React from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatKzt } from "@/engine/money";
import { RULES, type RuleId } from "@/data/rules";
import { getSource } from "@/data/sources";
import { cn } from "@/lib/utils";

export function Kzt({
  value,
  className,
}: {
  value: number;
  className?: string;
}) {
  return <span className={cn("tnum", className)}>{formatKzt(value)}</span>;
}

const VERDICT_CLASS: Record<string, string> = {
  SELLS: "verdict verdict-SELLS",
  TIGHT: "verdict verdict-TIGHT",
  NO_SELL: "verdict verdict-NO_SELL",
  BURN: "verdict verdict-BURN",
};

export function VerdictBadge({
  verdict,
  label,
  className,
}: {
  verdict: string;
  label: string;
  className?: string;
}) {
  return (
    <span className={cn(VERDICT_CLASS[verdict] ?? "verdict", className)}>{label}</span>
  );
}

const STATUS_LABEL: Record<string, string> = {
  VERIFIED_PRIMARY: "первоисточник",
  VERIFIED_SECONDARY: "вторичный источник",
  UNVERIFIED: "НЕ ПРОВЕРЕНО",
  STALE: "устарело",
};

/**
 * Тихий чип источника рядом с числом. UNVERIFIED — серый штрихованный
 * бейдж. Клик — провенанс: значение, дата, ссылка, статус.
 * Поиск правила — по ВНУТРЕННЕМУ id («kz.vat.standard»), ключи реестра — camelCase.
 */
export function SourceChip({
  ruleId,
  text,
  className,
}: {
  ruleId: RuleId | string;
  text?: string;
  className?: string;
}) {
  const rule = Object.values(RULES).find((r) => r.id === ruleId);
  const source = rule ? getSource(rule.sourceId) : undefined;
  if (!rule || !source) return null;
  const unverified = rule.status === "UNVERIFIED";

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "source-chip",
            unverified && "hatched px-1 rounded-sm",
            className,
          )}
          aria-label={`Источник: ${rule.titleRu}. Статус: ${STATUS_LABEL[rule.status]}`}
        >
          {text ?? (unverified ? STATUS_LABEL.UNVERIFIED : source.title.split(",")[0])}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        className="w-80 bg-card text-card-foreground border-line shadow-lg rounded-jolda text-xs leading-relaxed"
      >
        <p className="font-semibold text-[13px]">{rule.titleRu}</p>
        <p className="mt-1">
          Значение: <span className="tnum font-semibold">{rule.value} {rule.unit}</span>
          {rule.effectiveFrom && <> · действует с {rule.effectiveFrom}</>}
          {rule.effectiveTo && <> по {rule.effectiveTo}</>}
        </p>
        {rule.note && <p className="mt-1 text-muted-foreground">{rule.note}</p>}
        <p className="mt-2 flex items-center gap-1.5">
          <span
            className={cn(
              "inline-block px-1.5 py-0.5 rounded-sm text-[10px] font-semibold tracking-wide",
              unverified ? "hatched" : "bg-secondary",
            )}
          >
            {STATUS_LABEL[rule.status]}
          </span>
          <span className="text-muted-foreground">проверено {source.date}</span>
        </p>
        <p className="mt-2 break-all">
          <a
            href={source.url}
            target="_blank"
            rel="noreferrer"
            className="underline decoration-dotted underline-offset-2"
          >
            {source.title}
          </a>
        </p>
      </PopoverContent>
    </Popover>
  );
}

/** Чип для произвольного источника из реестра (без правила). */
export function RawSourceChip({
  sourceId,
  text,
  className,
}: {
  sourceId: string;
  text?: string;
  className?: string;
}) {
  const source = getSource(sourceId);
  if (!source) return null;
  const unverified = source.status === "UNVERIFIED";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn("source-chip", unverified && "hatched px-1 rounded-sm", className)}
          aria-label={`Источник: ${source.title}`}
        >
          {text ?? source.date}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        className="w-80 bg-card border-line shadow-lg rounded-jolda text-xs leading-relaxed"
      >
        <p className="font-semibold text-[13px]">{source.title}</p>
        {source.note && <p className="mt-1 text-muted-foreground">{source.note}</p>}
        <p className="mt-2 text-muted-foreground">дата: {source.date}</p>
        <p className="mt-2 break-all">
          <a href={source.url} target="_blank" rel="noreferrer" className="underline decoration-dotted underline-offset-2">
            {source.url}
          </a>
        </p>
      </PopoverContent>
    </Popover>
  );
}

export function SectionTitle({
  children,
  right,
  className,
}: {
  children: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1.5 mb-3", className)}>
      <h2 className="text-[15px] font-bold tracking-tight uppercase">{children}</h2>
      {right && <div className="ml-auto flex flex-wrap items-center gap-1.5">{right}</div>}
    </div>
  );
}

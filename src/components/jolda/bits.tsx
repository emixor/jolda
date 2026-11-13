"use client";
/**
 * Общие мелочи JOLDA: деньги, бейджи вердиктов, чип источника с провенансом,
 * заголовки экранов и секций — одна типографика на весь продукт.
 */
import * as React from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatKzt } from "@/engine/money";
import { RULES, type RuleId } from "@/data/rules";
import { getSource } from "@/data/sources";
import { getCopy } from "@/copy";
import { useJolda } from "@/lib/store";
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

/** Заголовок экрана (вкладки): 24–28px, кикер сверху, лид снизу. */
export function PageTitle({
  kicker,
  children,
  lead,
  right,
  className,
}: {
  kicker?: string;
  children: React.ReactNode;
  lead?: string;
  right?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-5", className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          {kicker && <p className="kicker mb-1.5">{kicker}</p>}
          <h1 className="text-2xl sm:text-[27px] font-bold tracking-tight leading-tight">
            {children}
          </h1>
        </div>
        {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
      </div>
      {lead && <p className="mt-2 text-[15px] text-ink-soft leading-relaxed max-w-3xl">{lead}</p>}
    </div>
  );
}

/** Маленькая рубрика внутри карточки. */
export function Kicker({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("kicker", className)}>{children}</p>;
}

/** Строка «метка — значение» с выравниванием чисел по правому краю. */
export function MetricRow({
  label,
  children,
  className,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 min-w-0", className)}>
      <span className="text-[13px] text-ink-soft leading-snug">{label}</span>
      <span className="text-sm font-semibold tnum text-right shrink-0">{children}</span>
    </div>
  );
}

/**
 * Тихий чип источника рядом с числом. UNVERIFIED — серый штрихованный
 * бейдж. Клик — провенанс: значение, дата, ссылка, статус.
 * Поиск правила — по ВНУТРЕННЕМУ id («kz.vat.standard»), ключи реестра — camelCase.
 *
 * external — источник ВНЕ реестра правил (проверенные факты API): имя, URL
 * и дата проверки. Тогда реестр не трогаем: чип открывает поповер со ссылкой.
 */
export function SourceChip({
  ruleId,
  text,
  className,
  external,
}: {
  ruleId?: RuleId | string;
  text?: string;
  className?: string;
  external?: { name: string; url: string; date: string };
}) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);

  if (external) {
    return (
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn("source-chip", className)}
            aria-label={`${c.sources.sourceWord}: ${external.name}. ${c.sources.verifiedOn} ${external.date}`}
          >
            {text ?? external.name.split(",")[0]}
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="top"
          className="w-80 bg-card text-card-foreground border-line shadow-lg rounded-jolda text-[13px] leading-relaxed"
        >
          <p className="font-semibold text-sm">{external.name}</p>
          <p className="mt-1 text-muted-foreground">
            {c.sources.verifiedOn} {external.date}
          </p>
          <p className="mt-2 break-all">
            <a
              href={external.url}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-dotted underline-offset-2"
            >
              {external.url}
            </a>
          </p>
        </PopoverContent>
      </Popover>
    );
  }

  const rule = Object.values(RULES).find((r) => r.id === ruleId);
  const source = rule ? getSource(rule.sourceId) : undefined;
  if (!rule || !source) return null;
  const unverified = rule.status === "UNVERIFIED";
  const statusLabel = c.sources.status[rule.status as keyof typeof c.sources.status] ?? rule.status;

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
          aria-label={`${c.sources.sourceWord}: ${rule.titleRu}. ${statusLabel}`}
        >
          {text ?? (unverified ? statusLabel : source.title.split(",")[0])}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        className="w-80 bg-card text-card-foreground border-line shadow-lg rounded-jolda text-[13px] leading-relaxed"
      >
        <p className="font-semibold text-sm">{rule.titleRu}</p>
        <p className="mt-1">
          {c.sources.valueLabel}: <span className="tnum font-semibold">{rule.value} {rule.unit}</span>
          {rule.effectiveFrom && <> · {c.sources.effectiveFrom} {rule.effectiveFrom}</>}
          {rule.effectiveTo && <> {c.sources.effectiveTo} {rule.effectiveTo}</>}
        </p>
        {rule.note && <p className="mt-1 text-muted-foreground">{rule.note}</p>}
        <p className="mt-2 flex items-center gap-1.5 flex-wrap">
          <span
            className={cn(
              "inline-block px-1.5 py-0.5 rounded-sm text-[11px] font-semibold tracking-wide",
              unverified ? "hatched" : "bg-secondary",
            )}
          >
            {statusLabel}
          </span>
          <span className="text-muted-foreground">{c.sources.verifiedOn} {source.date}</span>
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
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const source = getSource(sourceId);
  if (!source) return null;
  const unverified = source.status === "UNVERIFIED";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn("source-chip", unverified && "hatched px-1 rounded-sm", className)}
          aria-label={source.title}
        >
          {text ?? source.date}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        className="w-80 bg-card border-line shadow-lg rounded-jolda text-[13px] leading-relaxed"
      >
        <p className="font-semibold text-sm">{source.title}</p>
        {source.note && <p className="mt-1 text-muted-foreground">{source.note}</p>}
        <p className="mt-2 text-muted-foreground">{c.sources.dateLabel}: {source.date}</p>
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
    <div className={cn("flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2 mb-3", className)}>
      <h2 className="text-[17px] sm:text-lg font-bold tracking-tight leading-snug">{children}</h2>
      {right && <div className="ml-auto flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

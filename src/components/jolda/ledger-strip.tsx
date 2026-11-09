"use client";
/**
 * Гроссбух: счётчик пойманного + портфель.
 * Пойманное считается по вскрытиям — каждая цифра из разбора счёта,
 * не по фантазиям маркетинга. Портфель — из замороженных обещаний:
 * сколько партий в воздухе и сколько денег спит на границе.
 */
import * as React from "react";
import type { PromiseRecord } from "@/engine/types";
import { formatKzt } from "@/engine";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { Coins, Wallet } from "lucide-react";

interface AutopsyRow {
  netShiftedKzt: number;
}

export function LedgerStrip({ promises }: { promises: PromiseRecord[] }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const [caught, setCaught] = React.useState<number | null>(null);
  const [count, setCount] = React.useState(0);

  React.useEffect(() => {
    let dead = false;
    fetch("/api/autopsies")
      .then((r) => (r.ok ? r.json() : { autopsies: [] }))
      .then((d: { autopsies?: AutopsyRow[] }) => {
        if (dead) return;
        const rows = d.autopsies ?? [];
        setCount(rows.length);
        setCaught(rows.reduce((s, r) => s + (r.netShiftedKzt || 0), 0));
      })
      .catch(() => {
        if (!dead) setCaught(0);
      });
    return () => {
      dead = true;
    };
  }, []);

  const portfolio = React.useMemo(() => {
    const parties = promises.reduce((s, p) => s + p.totalKzt, 0);
    const border = promises.reduce(
      (s, p) => s + p.dutyKzt + p.vatKzt + p.feeKzt,
      0,
    );
    return { parties, border };
  }, [promises]);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-4">
      <div className="bg-card border border-line rounded-jolda px-3.5 py-3">
        <p className="kicker flex items-center gap-1.5">
          <Coins className="size-3.5" /> {c.ledger.caughtTitle}
        </p>
        <p className="text-xl font-bold tnum leading-tight mt-1.5">
          {caught == null ? "…" : `${caught.toLocaleString("ru-RU")} ₸`}
        </p>
        <p className="text-xs text-ink-soft mt-1 leading-snug">
          {count === 0 ? c.ledger.caughtZero : `${count} ${c.ledger.caughtSome}`}
        </p>
      </div>
      <div className="bg-card border border-line rounded-jolda px-3.5 py-3">
        <p className="kicker flex items-center gap-1.5">
          <Wallet className="size-3.5" /> {c.ledger.portfolioTitle}
        </p>
        <p className="text-xl font-bold tnum leading-tight mt-1.5">
          {promises.length}{" "}
          <span className="text-sm font-semibold">
            {promises.length === 1 ? c.ledger.promiseOne : c.ledger.promiseMany}
          </span>
        </p>
        <p className="text-xs text-ink-soft mt-1 leading-snug tnum">
          {c.ledger.portfolioNote
            .replace("{parties}", formatKzt(portfolio.parties))
            .replace("{border}", formatKzt(portfolio.border))}
        </p>
      </div>
    </div>
  );
}

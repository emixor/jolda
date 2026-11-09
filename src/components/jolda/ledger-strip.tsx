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
import { FileSearch, Wallet, Coins } from "lucide-react";

interface AutopsyRow {
  netShiftedKzt: number;
}

export function LedgerStrip({ promises }: { promises: PromiseRecord[] }) {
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
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
      <div className="bg-card border border-line rounded-jolda px-3 py-2.5">
        <p className="text-[10px] uppercase tracking-wide text-ink-soft font-bold flex items-center gap-1.5">
          <Coins className="size-3" /> Поймано по вскрытиям
        </p>
        <p className="text-lg font-bold tnum leading-tight mt-1">
          {caught == null ? "…" : `${caught.toLocaleString("ru-RU")} ₸`}
        </p>
        <p className="text-[11px] text-ink-soft mt-0.5 leading-snug">
          {count === 0
            ? "Вскрытий пока нет — счётчик честно на нуле, не по фантазиям."
            : `${count} вскрыти${count === 1 ? "е" : "й"}: каждая цифра — из разбора счёта, не из маркетинга.`}
        </p>
      </div>
      <div className="bg-card border border-line rounded-jolda px-3 py-2.5">
        <p className="text-[10px] uppercase tracking-wide text-ink-soft font-bold flex items-center gap-1.5">
          <Wallet className="size-3" /> Портфель
        </p>
        <p className="text-lg font-bold tnum leading-tight mt-1">
          {promises.length}{" "}
          <span className="text-sm font-semibold">
            {promises.length === 1 ? "обещание" : "обещаний"}
          </span>
        </p>
        <p className="text-[11px] text-ink-soft mt-0.5 leading-snug tnum">
          партий на {formatKzt(portfolio.parties)} · спит на границе{" "}
          {formatKzt(portfolio.border)} (пошлина+НДС+сбор)
        </p>
      </div>
    </div>
  );
}

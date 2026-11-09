"use client";
/**
 * Архив обещаний: локальные + серверные. Отпечаток, срок, версия,
 * дрейф-монитор: обещание пересчитывается сегодняшними правилами и
 * курсом — «в силе / под угрозой / умерло» и построчная дельта.
 */
import * as React from "react";
import {
  formatValidUntil,
  getStory,
  formatKzt,
  replayPromise,
  type ReplayResult,
} from "@/engine";
import type { PromiseRecord } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { PageTitle } from "./bits";
import { FxGuardBlock } from "./fx-guard-block";
import { LedgerStrip } from "./ledger-strip";
import { Button } from "@/components/ui/button";
import { Trash2, FileSearch, Check, Download, Activity } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";

/** CSV-экспорт архива: даты, коды, цены, отпечатки — для Excel и разговора с брокером. */
function exportCsv(promises: PromiseRecord[]): void {
  const header = [
    "publicId",
    "version",
    "parentPublicId",
    "создано",
    "действительно до",
    "история",
    "ТН ВЭД",
    "маршрут",
    "пост",
    "полка ₸/ед",
    "клиенту ₸/ед",
    "партия ₸",
    "отпечаток",
  ];
  const esc = (v: string | number | null) => {
    const s = String(v ?? "");
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = promises.map((p) =>
    [
      p.publicId,
      p.version,
      p.parentPublicId ?? "",
      p.createdAtIso,
      p.validUntilIso,
      p.shipment.storyId ?? "",
      p.catalogRow.tnved,
      p.routeId,
      p.postId ?? "",
      p.shelfCostPerUnit,
      p.clientPrice,
      p.totalKzt,
      p.fingerprint,
    ]
      .map(esc)
      .join(";"),
  );
  const csv = "\uFEFF" + [header.join(";"), ...rows].join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `jolda-promises-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ArchiveView() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const promises = useJolda((s) => s.promises);
  const removePromise = useJolda((s) => s.removePromise);
  const setLastPromise = useJolda((s) => s.setLastPromise);
  const setView = useJolda((s) => s.setView);

  const expired = (p: PromiseRecord) =>
    new Date(p.validUntilIso).getTime() < Date.now();

  if (promises.length === 0) {
    return (
      <div className="max-w-xl">
        <PageTitle kicker={c.archive.kicker}>{c.archive.title}</PageTitle>
        <p className="text-sm text-ink-soft bg-card border border-dashed border-line rounded-jolda p-4">
          {c.archive.empty}
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto">
      <PageTitle
        kicker={c.archive.kicker}
        lead={c.archive.lead}
        right={
          <span className="flex items-center gap-3 text-xs text-ink-soft">
            <button
              type="button"
              onClick={() => {
                exportCsv(promises);
                toast({ title: c.archive.csvDone });
              }}
              className="flex items-center gap-1.5 hover:text-ink transition-colors h-9"
            >
              <Download className="size-4" /> {c.archive.csv}
            </button>
            <span className="hidden sm:inline">{c.archive.localOnly}</span>
          </span>
        }
      >
        {c.archive.title}
      </PageTitle>
      <LedgerStrip promises={promises} />
      <ul className="space-y-2">
        {promises.map((p) => (
          <li
            key={p.publicId}
            className="bg-card border border-line rounded-jolda p-3.5 rise-in"
          >
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="stamp">{p.publicId}</span>
                  {p.version > 1 && (
                    <span className="text-xs font-semibold text-ink-soft">
                      {c.archive.versionWord} {p.version}
                      {p.parentPublicId ? ` ← ${p.parentPublicId}` : ""}
                    </span>
                  )}
                  {expired(p) ? (
                    <span className="text-xs font-semibold text-risk">{c.archive.expired}</span>
                  ) : (
                    <span className="text-xs font-semibold text-good tnum">
                      {c.archive.validUntilShort} {formatValidUntil(p.validUntilIso)}
                    </span>
                  )}
                </div>
                <p className="text-sm font-semibold mt-1.5">
                  {getStory(p.shipment.storyId ?? "")?.chip ?? p.catalogRow.nameRu} ·{" "}
                  {p.catalogRow.tnved} · {p.routeId}
                  {p.postId ? ` (${p.postId})` : ""}
                </p>
                <p className="text-[13px] text-ink-soft mt-0.5 tnum leading-snug">
                  {c.archive.shelfWord} {formatKzt(p.shelfCostPerUnit)}/{p.unitLabelRu} ·{" "}
                  {c.archive.clientWord} {formatKzt(p.clientPrice)} · {c.archive.batchWord}{" "}
                  {formatKzt(p.totalKzt)} · {c.archive.fingerprintWord} {p.fingerprint}
                </p>
              </div>
              <div className="flex flex-col gap-1.5 shrink-0">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs border-line bg-transparent hover:bg-accent"
                  onClick={() => {
                    setLastPromise(p.publicId);
                    setView("autopsy");
                  }}
                >
                  <FileSearch className="size-3.5" /> {c.archive.open}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs border-line bg-transparent hover:bg-accent text-risk"
                  onClick={() => removePromise(p.publicId)}
                >
                  <Trash2 className="size-3.5" /> {c.archive.remove}
                </Button>
              </div>
            </div>
            <DriftMonitor promise={p} />
          </li>
        ))}
      </ul>
      <p className={cn("mt-3 text-xs text-ink-soft flex items-center gap-1.5 leading-snug")}>
        <Check className="size-3.5 text-good shrink-0" />
        {c.archive.immutableNote}
      </p>
    </div>
  );
}

const DRIFT_STYLE: Record<ReplayResult["status"], string> = {
  OK: "bg-good-soft/70 border-good/40 text-good",
  AT_RISK: "bg-saffron/15 border-saffron/50 text-ink",
  DEAD: "bg-risk-soft/70 border-risk/40 text-risk",
};

/** Дрейф-монитор: пересчёт обещания сегодняшними правилами и курсом.
 *  Сворачивается до статуса; раскрывается в посточную дельту. */
function DriftMonitor({ promise }: { promise: PromiseRecord }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const [open, setOpen] = React.useState(false);
  const replay = React.useMemo(() => replayPromise(promise), [promise]);
  const DRIFT_LABEL: Record<ReplayResult["status"], string> = {
    OK: c.drift.okLabel,
    AT_RISK: c.drift.atRiskLabel,
    DEAD: c.drift.deadLabel,
  };

  return (
    <div className="mt-2.5 pt-2.5 border-t border-line">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full flex flex-wrap items-center gap-2 text-left min-h-9"
        aria-expanded={open}
      >
        <span
          className={cn(
            "text-[11px] font-bold px-2 py-0.5 rounded-sm border flex items-center gap-1",
            DRIFT_STYLE[replay.status],
          )}
        >
          <Activity className="size-3.5" aria-hidden /> {DRIFT_LABEL[replay.status]}
        </span>
        <span className="text-[13px] text-ink-soft tnum">
          {c.drift.shelfThen} {replay.shelfFrozenKzt.toLocaleString("ru-RU")} → {c.drift.shelfNow}{" "}
          {replay.shelfNowKzt.toLocaleString("ru-RU")} ₸{" "}
          ({replay.driftPct > 0 ? "+" : ""}
          {replay.driftPct.toString().replace(".", ",")}%)
        </span>
      </button>
      {open && (
        <div className="mt-2 rise-in">
          <p className="text-[13px] leading-relaxed">{replay.sentenceRu}</p>
          <FxGuardBlock record={promise} />
          <p className="kicker !text-[11px] mt-2.5 mb-1.5">{c.drift.lines}</p>
          <ul className="max-h-48 overflow-y-auto jolda-scroll text-[13px] tnum space-y-1">
            {replay.lines.map((l) => (
              <li
                key={l.key}
                className={cn(
                  "flex items-baseline justify-between gap-3",
                  l.diffKzt === 0 ? "text-ink-soft" : l.diffKzt > 0 ? "text-risk" : "text-good",
                )}
              >
                <span className="font-sans">{l.labelRu}</span>
                <span className="tnum">
                  {l.frozenKzt.toLocaleString("ru-RU")} → {l.nowKzt.toLocaleString("ru-RU")}
                  {l.diffKzt !== 0 && (
                    <span className="font-semibold">
                      {" "}
                      ({l.diffKzt > 0 ? "+" : ""}
                      {l.diffKzt.toLocaleString("ru-RU")})
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

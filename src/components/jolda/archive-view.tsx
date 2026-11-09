"use client";
/**
 * Архив обещаний: локальные + серверные. Отпечаток, срок, версия.
 * Открыть в «Вскрытии» одним кликом.
 */
import * as React from "react";
import { formatValidUntil, getStory, formatKzt } from "@/engine";
import type { PromiseRecord } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { SectionTitle } from "./bits";
import { Button } from "@/components/ui/button";
import { Trash2, FileSearch, Check, Download } from "lucide-react";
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
        <SectionTitle>{c.archive.title}</SectionTitle>
        <p className="text-sm text-ink-soft bg-card border border-dashed border-line rounded-jolda p-4">
          {c.archive.empty}
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto">
      <SectionTitle
        right={
          <span className="flex items-center gap-3 text-[11px] text-ink-soft normal-case font-normal">
            <button
              type="button"
              onClick={() => {
                exportCsv(promises);
                toast({ title: c.archive.csvDone });
              }}
              className="flex items-center gap-1 hover:text-ink transition-colors"
            >
              <Download className="size-3" /> {c.archive.csv}
            </button>
            <span className="hidden sm:inline">{c.archive.localOnly}</span>
          </span>
        }
      >
        {c.archive.title}
      </SectionTitle>
      <ul className="space-y-2">
        {promises.map((p) => (
          <li
            key={p.publicId}
            className="bg-card border border-line rounded-jolda p-3.5 flex items-start gap-3 rise-in"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="stamp">{p.publicId}</span>
                {p.version > 1 && (
                  <span className="text-[10px] font-semibold text-ink-soft">
                    версия {p.version}
                    {p.parentPublicId ? ` ← ${p.parentPublicId}` : ""}
                  </span>
                )}
                {expired(p) ? (
                  <span className="text-[10px] font-semibold text-risk">истекло</span>
                ) : (
                  <span className="text-[10px] font-semibold text-good tnum">
                    до {formatValidUntil(p.validUntilIso)}
                  </span>
                )}
              </div>
              <p className="text-sm font-semibold mt-1.5">
                {getStory(p.shipment.storyId ?? "")?.chip ?? p.catalogRow.nameRu} ·{" "}
                {p.catalogRow.tnved} · {p.routeId}
                {p.postId ? ` (${p.postId})` : ""}
              </p>
              <p className="text-xs text-ink-soft mt-0.5 tnum">
                полка {formatKzt(p.shelfCostPerUnit)}/{p.unitLabelRu} · клиенту{" "}
                {formatKzt(p.clientPrice)} · партия {formatKzt(p.totalKzt)} ·{" "}
                отпечаток {p.fingerprint}
              </p>
            </div>
            <div className="flex flex-col gap-1.5 shrink-0">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[11px] border-line bg-transparent hover:bg-accent"
                onClick={() => {
                  setLastPromise(p.publicId);
                  setView("autopsy");
                }}
              >
                <FileSearch className="size-3" /> {c.archive.open}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[11px] border-line bg-transparent hover:bg-accent text-risk"
                onClick={() => removePromise(p.publicId)}
              >
                <Trash2 className="size-3" /> {c.archive.remove}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <p className={cn("mt-3 text-[11px] text-ink-soft flex items-center gap-1.5")}>
        <Check className="size-3 text-good" />
        {c.archive.immutableNote}
      </p>
    </div>
  );
}

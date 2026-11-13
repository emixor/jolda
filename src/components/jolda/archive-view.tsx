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
import { getDocsCopy } from "@/copy/docs";
import { getFilesCopy } from "@/copy/files";
import { askEventPayload, formatDateRu, sortFilesForLibrary } from "@/lib/docs-client";
import type { FileDTO } from "@/lib/files/types";
import { humanSize } from "@/lib/files/types";
import { PageTitle, SectionTitle } from "./bits";
import { FxGuardBlock } from "./fx-guard-block";
import { LedgerStrip } from "./ledger-strip";
import {
  FileIcon,
  FilePreview,
  FileStatusDot,
  categoryLabel,
  fileStatusLabel,
} from "./file-attach";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Trash2, FileSearch, Check, Download, Activity, ChevronDown, MessageCircle } from "lucide-react";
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
        <DocumentsPanel />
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

      {/* Библиотека документов: файлы из Вскрытия и чата Жола */}
      <DocumentsPanel />
    </div>
  );
}

const DRIFT_STYLE: Record<ReplayResult["status"], string> = {
  OK: "bg-good-soft/70 border-good/40 text-good",
  AT_RISK: "bg-saffron/15 border-saffron/50 text-ink",
  DEAD: "bg-risk-soft/70 border-risk/40 text-risk",
};

/**
 * Библиотека документов: всё, что импортёр получил файлом и загрузил в JOLDA —
 * на Вскрытии или в чате Жола. Превью внутри, скачивание, вопрос Жолу,
 * удаление с подтверждением. Список грузится на монтирование и живёт
 * после мутаций — архив обещаний не трогаем.
 */
function DocumentsPanel() {
  const locale = useJolda((s) => s.locale);
  const dc = getDocsCopy(locale);
  const fc = getFilesCopy(locale);
  // null — ещё грузим; после — сортированный список (может быть пустым).
  const [files, setFiles] = React.useState<FileDTO[] | null>(null);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = React.useState<FileDTO | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/files");
      if (!res.ok) throw new Error("bad status");
      const data = await res.json();
      setFiles(Array.isArray(data.files) ? sortFilesForLibrary(data.files) : []);
    } catch {
      setFiles([]); // тихо: библиотека — обогащение, архив живёт и без неё
    }
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  /** Контракт чата Жола: событие с вопросом и вложением + открытый ящик. */
  const askZhol = (file: FileDTO) => {
    window.dispatchEvent(
      new CustomEvent("jolda:ask", { detail: askEventPayload(file) }),
    );
    useJolda.getState().toggleJol(true);
  };

  const confirmDelete = async () => {
    const file = pendingDelete;
    setPendingDelete(null);
    if (!file) return;
    try {
      const res = await fetch(`/api/files/${file.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("bad status");
      setFiles((prev) => (prev ? prev.filter((f) => f.id !== file.id) : prev));
      if (expandedId === file.id) setExpandedId(null);
      toast({ title: dc.docsDeletedToast });
    } catch {
      toast({ title: dc.docsDeleteFailedToast, variant: "destructive" });
    }
  };

  return (
    <section aria-label={dc.docsTitle} className="mt-6">
      <SectionTitle
        right={
          files != null && files.length > 0 ? (
            <span className="stamp !text-[10px] tnum">{files.length}</span>
          ) : undefined
        }
      >
        {dc.docsTitle}
      </SectionTitle>

      {files == null ? (
        <div className="space-y-2" aria-busy="true">
          {[0, 1].map((i) => (
            <div key={i} className="bg-card border border-line rounded-jolda p-3">
              <div className="h-4 w-2/3 rounded bg-accent animate-pulse" />
              <div className="mt-2 h-3 w-1/3 rounded bg-accent animate-pulse" />
            </div>
          ))}
        </div>
      ) : files.length === 0 ? (
        <p className="text-sm text-ink-soft bg-card border border-dashed border-line rounded-jolda p-4">
          {dc.docsEmpty}
        </p>
      ) : (
        <ul className="max-h-96 overflow-y-auto jolda-scroll space-y-2 pr-0.5">
          {files.map((f) => {
            const open = expandedId === f.id;
            return (
              <li key={f.id} className="bg-card border border-line rounded-jolda overflow-hidden rise-in">
                <button
                  type="button"
                  onClick={() => setExpandedId(open ? null : f.id)}
                  aria-expanded={open}
                  className="w-full flex items-center gap-2.5 p-3 text-left min-h-11 hover:bg-accent/60 transition-colors"
                >
                  <FileIcon category={f.category} className="size-4 shrink-0 text-ink-soft" />
                  <span className="hidden sm:inline text-[11px] text-ink-soft shrink-0">
                    {categoryLabel(fc, f.category)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium leading-snug">
                      {f.filename}
                    </span>
                    <span className="block text-[11px] text-ink-soft tnum">
                      {humanSize(f.sizeBytes)} · {formatDateRu(f.createdAt)}
                      {f.pages != null ? ` · ${f.pages} ${fc.pages}` : ""}
                    </span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0 text-[11px] text-ink-soft whitespace-nowrap">
                    <FileStatusDot status={f.status} />
                    <span className="hidden sm:inline">{fileStatusLabel(fc, f.status)}</span>
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-4 shrink-0 text-ink-soft transition-transform",
                      open && "rotate-180",
                    )}
                    aria-hidden
                  />
                </button>
                {open && (
                  <div className="border-t border-line p-3 space-y-3 rise-in">
                    <FilePreview file={f} locale={locale} />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="h-9 text-xs border-line bg-transparent hover:bg-accent"
                      >
                        <a href={`/api/files/${f.id}/content`} download={f.filename}>
                          <Download className="size-3.5" /> {fc.download}
                        </a>
                      </Button>
                      <Button
                        size="sm"
                        className="h-9 text-xs bg-ink text-paper hover:bg-ink/90"
                        onClick={() => askZhol(f)}
                      >
                        <MessageCircle className="size-3.5" /> {dc.docsAsk}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-9 text-xs border-line bg-transparent hover:bg-accent text-risk"
                        onClick={() => setPendingDelete(f)}
                      >
                        <Trash2 className="size-3.5" /> {fc.delete}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Подтверждение удаления — одно на панель, для файла в pendingDelete */}
      <AlertDialog open={pendingDelete != null} onOpenChange={(o) => !o && setPendingDelete(null)}>
        <AlertDialogContent className="bg-card border-line rounded-jolda max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base font-bold">{dc.docsDeleteTitle}</AlertDialogTitle>
            <AlertDialogDescription className="text-[13px] leading-relaxed">
              {dc.docsDeleteDesc.replace("{name}", pendingDelete?.filename ?? "")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="h-10 text-[13px] border-line bg-transparent">
              {dc.docsDeleteCancel}
            </AlertDialogCancel>
            <AlertDialogAction
              className="h-10 text-[13px] bg-ink text-paper hover:bg-ink/90"
              onClick={confirmDelete}
            >
              {dc.docsDeleteConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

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

"use client";
/**
 * Вскрытие: выбираете обещание, вставляете счёт экспедитора (или берёте
 * DEMO-файл), жмёте «разобрать». Разница детерминирована. Призраки — красным.
 * Абзац можно переписать моделью — цифры движка показываются рядом всегда.
 * Эстетика — аудиторский отчёт: важное видно, страница не сплошь красная.
 */
import * as React from "react";
import {
  runAutopsy,
  parseInvoice,
  INVOICES,
  formatKzt,
  getStory,
} from "@/engine";
import type { AutopsyResult, PromiseRecord } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { PageTitle, Kzt } from "./bits";
import { LedgerStrip } from "./ledger-strip";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { FileSearch, Ghost, Sparkles, TriangleAlert } from "lucide-react";
import { useUpload, FileDropZone } from "./file-attach";
import { getDocsCopy } from "@/copy/docs";
import { invoiceTextFromUpload } from "@/lib/docs-client";
import type { FileDetailDTO } from "@/lib/files/types";
import { humanSize } from "@/lib/files/types";

export function AutopsyView() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const promises = useJolda((s) => s.promises);
  const lastPromisePublicId = useJolda((s) => s.lastPromisePublicId);
  const [selectedId, setSelectedId] = React.useState<string>(
    lastPromisePublicId ?? promises[0]?.publicId ?? "",
  );
  const [invoiceText, setInvoiceText] = React.useState(
    INVOICES.invoices.find((i) => i.id === "arba-freight-112")?.text ?? "",
  );
  const [result, setResult] = React.useState<AutopsyResult | null>(null);
  const [modelText, setModelText] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // Файл → текст счёта: фото PDF-счёта из WhatsApp проходит тот же движок.
  const dc = getDocsCopy(locale);
  const { uploading, uploadFile } = useUpload();
  const [detailBusy, setDetailBusy] = React.useState(false);
  const fileBusy = uploading || detailBusy;

  const onInvoiceFile = async (f: File) => {
    const uploaded = await uploadFile(f, locale);
    if (!uploaded) {
      // Ошибка загрузки: покажем и в тосте этого экрана (сеть/лимит/формат).
      toast({
        title: dc.autopsyFileFailed,
        description: dc.autopsyFileFailedDesc,
        variant: "destructive",
      });
      return;
    }
    setDetailBusy(true);
    try {
      const res = await fetch(`/api/files/${uploaded.id}`);
      if (!res.ok) throw new Error("bad status");
      const data = await res.json();
      const outcome = invoiceTextFromUpload(data.file as FileDetailDTO);
      if (outcome.ok) {
        setInvoiceText(outcome.text);
        toast({
          title: dc.autopsyFileRead,
          description: `${uploaded.filename} · ${humanSize(uploaded.sizeBytes)}`,
        });
      } else {
        toast({
          title: outcome.reason === "failed" ? dc.autopsyFileFailed : dc.autopsyFileEmpty,
          description:
            outcome.reason === "failed"
              ? (data.file as FileDetailDTO).error ?? dc.autopsyFileFailedDesc
              : dc.autopsyFileEmptyDesc,
          variant: "destructive",
        });
      }
    } catch {
      toast({
        title: dc.autopsyFileFailed,
        description: dc.autopsyFileFailedDesc,
        variant: "destructive",
      });
    } finally {
      setDetailBusy(false);
    }
  };

  const promise: PromiseRecord | undefined =
    promises.find((p) => p.publicId === selectedId) ?? promises[0];

  const run = () => {
    if (!promise) return;
    const parsed = parseInvoice(invoiceText);
    if (parsed.lines.length === 0) {
      toast({
        title: c.autopsyView.noLines,
        description: c.autopsyView.noLinesHint,
        variant: "destructive",
      });
      return;
    }
    const r = runAutopsy(promise, invoiceText);
    setResult(r);
    setModelText(null);
    toast({
      title: r.flags.length === 0 ? c.autopsyView.clean : `${c.autopsyView.flagsToast}: ${r.flags.length}`,
      description:
        r.flags.length === 0
          ? c.autopsyView.cleanToast
          : r.flags.map((f) => f.code).join(", "),
      variant: r.flags.length === 0 ? "default" : "destructive",
    });
    // Аудит-трейл на сервер: какие флаги поднялись и на сколько подвинули.
    fetch("/api/autopsies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        promisePublicId: promise.publicId,
        flagCodes: r.flags.map((f) => f.code),
        netShiftedKzt: r.netShiftedKzt,
        dutyGapKzt: r.dutyGapKzt,
      }),
    }).catch(() => {
      /* тихо: демо живёт без сети */
    });
  };

  const explainWithModel = async () => {
    if (!result) return;
    setBusy(true);
    try {
      const res = await fetch("/api/ai/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "dispute",
          promise: { publicId: result.promise.publicId, fingerprint: result.promise.fingerprint },
          flags: result.flags,
          netShiftedKzt: result.netShiftedKzt,
          paragraph: result.paragraphRu,
        }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (typeof data.text === "string" && data.text.length > 40) {
        setModelText(data.text);
      } else {
        throw new Error();
      }
    } catch {
      // Тихо: шаблон уже правильный, модель — украшение.
      setModelText(null);
      toast({ title: c.autopsyView.modelOffline });
    } finally {
      setBusy(false);
    }
  };

  if (promises.length === 0) {
    return (
      <div className="max-w-xl">
        <PageTitle kicker={c.autopsyView.kicker}>{c.autopsyView.title}</PageTitle>
        <p className="text-sm text-ink-soft bg-card border border-dashed border-line rounded-jolda p-4">
          {c.autopsyView.noPromise}
        </p>
      </div>
    );
  }

  return (
    <div>
      <PageTitle kicker={c.autopsyView.kicker} lead={c.autopsyView.lead}>
        {c.autopsyView.title}
      </PageTitle>
      <LedgerStrip promises={promises} />

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Слева: выбор обещания + счёт */}
        <div className="min-w-0">
          <div className="bg-card border border-line rounded-jolda p-4 sm:p-5 space-y-3.5">
            <div className="grid gap-1.5">
              <Label className="text-[13px] text-ink-soft">{c.autopsyView.selectPromise}</Label>
              <Select value={selectedId} onValueChange={setSelectedId}>
                <SelectTrigger className="bg-background border-input h-10 text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-card border-line max-h-64 jolda-scroll">
                  {promises.map((p) => (
                    <SelectItem key={p.publicId} value={p.publicId}>
                      {p.publicId} · {getStory(p.shipment.storyId ?? "")?.chip ?? p.catalogRow.nameRu} ·{" "}
                      {formatKzt(p.shelfCostPerUnit)}/{p.unitLabelRu}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="invoice-text" className="text-[13px] text-ink-soft">
                  {c.autopsyView.invoiceLabel}
                </Label>
                <span className="stamp !text-[10px]">{c.autopsyView.demoFile}</span>
              </div>
              <FileDropZone compact locale={locale} busy={fileBusy} onFile={onInvoiceFile} />
              <Textarea
                id="invoice-text"
                value={invoiceText}
                onChange={(e) => setInvoiceText(e.target.value)}
                className="bg-background border-input min-h-56 text-[13px] tnum leading-relaxed font-mono resize-none"
              />
              <div className="flex flex-wrap gap-1.5">
                {INVOICES.invoices.map((inv) => (
                  <Button
                    key={inv.id}
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs border-line bg-transparent hover:bg-accent"
                    onClick={() => setInvoiceText(inv.text)}
                  >
                    {inv.id === "clean-freight-113" ? c.autopsyView.invoiceClean : c.autopsyView.invoicePhantom}
                  </Button>
                ))}
              </div>
            </div>

            <Button
              onClick={run}
              className="w-full h-11 bg-ink text-paper hover:bg-ink/90 text-sm font-semibold"
            >
              <FileSearch className="size-4" /> {c.autopsyView.run}
            </Button>
          </div>
        </div>

        {/* Справа: результат */}
        <div className="min-w-0">
          {result ? (
            <div className="space-y-3 rise-in">
              {/* Итоговая сумма подвинули */}
              <div
                className={cn(
                  "rounded-jolda p-4 border",
                  result.netShiftedKzt > 0
                    ? "bg-risk-soft border-risk"
                    : "bg-good-soft border-good",
                )}
              >
                <p className="text-xs text-ink-soft tnum">
                  {result.promise.publicId} · {result.promise.fingerprint}
                </p>
                {result.netShiftedKzt > 0 ? (
                  <p className="mt-1 text-lg font-bold tnum text-risk">
                    {c.autopsyView.netShift} {formatKzt(result.netShiftedKzt)}
                  </p>
                ) : (
                  <p className="mt-1 text-lg font-bold text-good">{c.autopsyView.clean}</p>
                )}
                {Math.abs(result.dutyGapKzt) > 100 && (
                  <p className="mt-1 text-[13px] text-risk font-medium tnum">
                    {c.autopsyView.dutyGap}: {formatKzt(Math.abs(result.dutyGapKzt))}
                  </p>
                )}
              </div>

              {/* Флаги */}
              {result.flags.length > 0 && (
                <ul className="space-y-2">
                  {result.flags.map((f, i) => (
                    <li
                      key={i}
                      className={cn(
                        "text-[13px] rounded-jolda px-3.5 py-2.5 leading-snug",
                        f.code === "PHANTOM_LINE"
                          ? "phantom-row"
                          : f.code === "TOTAL_NOT_SUM_OF_LINES" || f.code === "DUTY_RECOMPUTE_MISMATCH" || f.code === "VAT_RECOMPUTE_MISMATCH"
                            ? "bg-risk-soft text-risk border border-risk/50 rounded-jolda"
                            : "bg-saffron-soft border border-saffron/60",
                      )}
                    >
                      <span className="font-semibold flex items-center gap-1.5">
                        {f.code === "PHANTOM_LINE" ? (
                          <>
                            <Ghost className="size-4" /> {c.autopsyView.phantom}
                          </>
                        ) : (
                          <>
                            <TriangleAlert className="size-4" /> {f.code}
                          </>
                        )}
                      </span>
                      <span className="block mt-1">{f.textRu}</span>
                      {f.suggestedCauseRu && (
                        <span className="block mt-1 text-xs text-ink-soft">
                          {c.autopsyView.cause}: {f.suggestedCauseRu}.
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {/* Таблица обещали/пришло/разница */}
              <div className="bg-card border border-line rounded-jolda overflow-hidden">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-b border-line text-ink-soft">
                      <th className="text-left font-medium px-3 py-2.5">{c.autopsyView.rowCol}</th>
                      <th className="text-right font-medium px-2 py-2.5">{c.autopsyView.promised}</th>
                      <th className="text-right font-medium px-2 py-2.5">{c.autopsyView.came}</th>
                      <th className="text-right font-medium px-3 py-2.5">{c.autopsyView.diff}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {result.table.map((row, i) => (
                      <tr key={i} className={row.phantom ? "phantom-row" : undefined}>
                        <td className="px-3 py-2.5 font-medium max-w-40 truncate">{row.labelRu}</td>
                        <td className="px-2 py-2.5 text-right tnum text-ink-soft">
                          {row.promisedKzt != null ? formatKzt(row.promisedKzt) : "—"}
                        </td>
                        <td className="px-2 py-2.5 text-right tnum font-semibold">
                          {row.cameKzt != null ? formatKzt(row.cameKzt) : "—"}
                        </td>
                        <td
                          className={cn(
                            "px-3 py-2.5 text-right tnum font-semibold",
                            (row.diffKzt ?? 0) > 0 && "text-risk",
                          )}
                        >
                          {row.diffKzt != null
                            ? row.diffKzt > 0
                              ? `+${formatKzt(row.diffKzt)}`
                              : formatKzt(row.diffKzt)
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Абзац + модель */}
              <div className="bg-card border border-line rounded-jolda p-3.5">
                <div className="flex items-center justify-between mb-2">
                  <p className="kicker">{c.autopsyView.explain}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs border-line bg-transparent hover:bg-accent"
                    onClick={explainWithModel}
                    disabled={busy}
                  >
                    <Sparkles className="size-3.5" /> {busy ? c.common.loading : c.autopsyView.rewrite}
                  </Button>
                </div>
                <p className="text-[13px] leading-relaxed">
                  {modelText ?? result.paragraphRu}
                </p>
                <p className="text-xs text-ink-soft mt-2">
                  {c.autopsyView.engineNote}
                </p>
              </div>
            </div>
          ) : (
            <div className="bg-card border border-dashed border-line rounded-jolda p-4 sm:p-5 text-sm text-ink-soft leading-relaxed">
              {c.autopsyView.emptyHint.replace("{run}", c.autopsyView.run)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

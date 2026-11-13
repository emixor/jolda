"use client";
/**
 * Композер: истории, сообщение поставщика, поля, которые заполнил
 * извлекатель и которые она может поправить. Кнопка «Посчитать полку»
 * всегда прогоняет извлекатель по тексту (как обещает сценарий демо),
 * считает полку с текущими «что-если» и ведёт к результату. Работает офлайн.
 *
 * Группы: Партия → Коммерческие условия → Происхождение и страховка →
 * (сворачиваемые) допущения. Сетка полей — контейнерными запросами:
 * колонка Стола узкая, вьюпорт здесь врёт.
 * Честность: источник полей всегда виден — фикстура / извлекатель / модель.
 */
import * as React from "react";
import {
  STORIES,
  deterministicExtract,
  CATALOG,
  computeLanded,
  formatKzt,
  type ExtractDraft,
} from "@/engine";
import type { CatalogRow, CurrencyCode, Incoterm, Origin, PostId, Shipment } from "@/engine/types";
import { useJolda, hasManualEdits, whatIfOverrides } from "@/lib/store";
import { getCopy } from "@/copy";
import { SectionTitle } from "./bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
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
import { ChevronDown, Sparkles, PenLine, Calculator } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";
import { useUpload, AttachButton } from "./file-attach";
import { getDocsCopy } from "@/copy/docs";
import { getFilesCopy } from "@/copy/files";
import {
  draftFromExtractResponse,
  invoiceTextFromUpload,
  textForExtract,
} from "@/lib/docs-client";
import type { FileDetailDTO } from "@/lib/files/types";

const CURRENCIES: CurrencyCode[] = ["CNY", "USD", "EUR", "UZS", "KZT"];
const INCOTERMS: Array<{ id: Incoterm; gloss: string }> = [
  { id: "EXW", gloss: "забираете сами" },
  { id: "FCA", gloss: "поставщик передаёт перевозчику" },
  { id: "DAP", gloss: "доставлено, но не растаможено" },
];

export function Composer() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const storyId = useJolda((s) => s.storyId);
  const shipment = useJolda((s) => s.shipment);
  const messageText = useJolda((s) => s.messageText);
  const loadStory = useJolda((s) => s.loadStory);
  const patchShipment = useJolda((s) => s.patchShipment);
  const setMessageText = useJolda((s) => s.setMessageText);

  const [extractSource, setExtractSource] = React.useState<"fixture" | "local" | "model">("fixture");
  const [busy, setBusy] = React.useState(false);
  const [pendingStory, setPendingStory] = React.useState<string | null>(null);
  // Файл поставщика: тот же путь извлечения, что и вставленное сообщение.
  const dc = getDocsCopy(locale);
  const fc = getFilesCopy(locale);
  const { uploading, uploadFile } = useUpload();
  const [fileBusy, setFileBusy] = React.useState(false);

  /** Смена истории с честным предупреждением, если есть ручные правки. */
  const switchStory = (id: string) => {
    if (id === storyId) return;
    const st = useJolda.getState();
    if (hasManualEdits({ storyId: st.storyId, shipment: st.shipment, messageText: st.messageText, whatIf: st.whatIf })) {
      setPendingStory(id);
      return;
    }
    loadStory(id);
    setExtractSource("fixture");
  };

  const applyDraft = (draft: ExtractDraft, source: "local" | "model") => {
    const patch: Partial<Shipment> = {};
    if (draft.origin) patch.origin = draft.origin;
    if (draft.pieces != null) patch.pieces = draft.pieces;
    if (draft.chargeableKg != null) patch.chargeableKg = draft.chargeableKg;
    if (draft.volumeM3 != null) patch.volumeM3 = draft.volumeM3;
    if (draft.currency) patch.currency = draft.currency;
    if (draft.incoterm) patch.incoterm = draft.incoterm;
    if (draft.unitPrice != null) patch.unitPrice = draft.unitPrice;
    if (draft.goodsValue != null) patch.goodsValue = draft.goodsValue;
    if (draft.originCertState) patch.originCertState = draft.originCertState;
    if (draft.bazaarCeiling != null) patch.bazaarCeiling = draft.bazaarCeiling;
    if (draft.catalogRowId) patch.catalogRowId = draft.catalogRowId;
    if (Object.keys(patch).length > 0) {
      patchShipment(patch);
      setExtractSource(source);
    }
  };

  /** Офлайн-извлечение: детерминированный парсер. Работает без сети. */
  const parseLocally = () => {
    const draft = deterministicExtract(messageText);
    applyDraft(draft, "local");
    const fields = Object.keys(draft).length;
    toast({
      title: fields > 1 ? c.composer.parsed : c.composer.parsedFew,
      description:
        fields > 1
          ? `${c.composer.readLocally}: ${Object.keys(draft).join(", ")}`
          : "Проверьте поля руками — сообщение нестандартное.",
    });
    return fields;
  };

  /** Усиление моделью: один вызов API, тихий фолбэк на локальный парсер. */
  const parseWithModel = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/ai/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: messageText }),
      });
      if (!res.ok) throw new Error("bad status");
      const data = await res.json();
      if (data.draft && Object.keys(data.draft).length > 0) {
        applyDraft(data.draft, "model");
        toast({
          title: c.composer.parsed,
          description: c.composer.readByModel,
        });
      } else {
        parseLocally();
      }
    } catch {
      parseLocally();
    } finally {
      setBusy(false);
    }
  };

  /**
   * Файл → текст → тот же путь, что вставленное сообщение: модель, а при
   * пустом ответе или сбое — детерминированный парсер по тексту файла.
   */
  const extractFromText = async (text: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/ai/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: textForExtract(text) }),
      });
      if (!res.ok) throw new Error("bad status");
      const data = await res.json();
      const draft = draftFromExtractResponse(data);
      if (Object.keys(draft).length > 0) {
        applyDraft(draft, "model");
        toast({
          title: dc.composerFileParsed,
          description: dc.composerFileParsedDesc,
        });
      } else {
        const local = deterministicExtract(text);
        applyDraft(local, "local");
        toast({
          title: Object.keys(local).length > 1 ? c.composer.parsed : c.composer.parsedFew,
          description:
            Object.keys(local).length > 1
              ? `${c.composer.readLocally}: ${Object.keys(local).join(", ")}`
              : "Проверьте поля руками — файл нестандартный.",
        });
      }
    } catch {
      const local = deterministicExtract(text);
      applyDraft(local, "local");
      toast({
        title: c.composer.parsedFew,
        description: "Сеть не ответила — поля заполнены локальным парсером по тексту файла.",
      });
    } finally {
      setBusy(false);
    }
  };

  /** Голосовое, фото счёта или PDF: сервер читает файл, текст — в поле сообщения. */
  const onSupplierFile = async (f: File) => {
    setFileBusy(true);
    try {
      const uploaded = await uploadFile(f, locale);
      if (!uploaded) {
        toast({
          title: dc.composerFileFailed,
          description: dc.composerFileFailedDesc,
          variant: "destructive",
        });
        return;
      }
      const res = await fetch(`/api/files/${uploaded.id}`);
      if (!res.ok) throw new Error("bad status");
      const data = await res.json();
      const outcome = invoiceTextFromUpload(data.file as FileDetailDTO);
      if (!outcome.ok) {
        toast({
          title: outcome.reason === "failed" ? dc.composerFileFailed : dc.composerFileNoText,
          description:
            outcome.reason === "failed"
              ? (data.file as FileDetailDTO).error ?? dc.composerFileFailedDesc
              : dc.composerFileNoTextDesc,
          variant: "destructive",
        });
        return;
      }
      // Текст файла — в то же поле, что и вставленное сообщение: видно и правится.
      setMessageText(outcome.text);
      await extractFromText(outcome.text);
    } catch {
      toast({
        title: dc.composerFileFailed,
        description: dc.composerFileFailedDesc,
        variant: "destructive",
      });
    } finally {
      setFileBusy(false);
    }
  };

  /**
   * Главная кнопка: прогнать извлекатель по сообщению (всегда — как в сценарии
   * демо), посчитать полку с текущими «что-если» и привести глаз к результату.
   */
  const computeShelf = () => {
    parseLocally();
    // Полка считается локальным движком — сеть не нужна; «что-если» учитывается.
    const state = useJolda.getState();
    const landed = computeLanded(state.shipment, whatIfOverrides(state.whatIf));
    const winner = landed.quotes.find((q) => q.isWinner);
    if (winner) {
      toast({
        title: `Полка: ${formatKzt(winner.shelfCostPerUnit)}/${landed.catalogRow.unitKind === "kg" ? "кг" : "шт"}`,
        description: `${c.verdicts[winner.verdict]} · ${winner.verdictReasonRu}`,
      });
    }
    document.getElementById("shelf-hero")?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const story = STORIES.find((s) => s.id === storyId);
  const selectedRow = CATALOG.find((r) => r.id === shipment.catalogRowId);
  const isUz = shipment.origin === "UZ";

  return (
    <section aria-label={c.composer.title} className="mb-6">
      <SectionTitle
        right={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-[13px] border-line bg-transparent hover:bg-accent"
              onClick={parseLocally}
            >
              <PenLine className="size-3.5" /> {c.composer.readLocally}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-[13px] border-line bg-transparent hover:bg-accent"
              onClick={parseWithModel}
              disabled={busy}
            >
              <Sparkles className="size-3.5" /> {c.composer.readByModel}
            </Button>
          </div>
        }
      >
        {c.composer.title}
      </SectionTitle>

      <div id="supplier-msg" className="bg-card border border-line rounded-jolda p-4 sm:p-5 scroll-mt-24">
        {/* Истории */}
        <div className="flex flex-wrap gap-1.5 mb-4" role="group" aria-label={c.composer.storiesLabel}>
          {STORIES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => switchStory(s.id)}
              className={cn(
                "px-3.5 h-9 rounded-full text-[13px] font-medium border transition-colors",
                storyId === s.id
                  ? "bg-ink text-paper border-ink"
                  : "bg-transparent border-line hover:bg-accent",
              )}
              aria-pressed={storyId === s.id}
            >
              {locale === "kz" ? s.chipKz : s.chip}
            </button>
          ))}
        </div>

        {/* Сообщение */}
        <div className="grid gap-1.5 mb-4">
          <Label htmlFor="supplier-msg-text" className="sr-only">
            {c.composer.title}
          </Label>
          <Textarea
            id="supplier-msg-text"
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            className="bg-background border-input min-h-24 text-sm leading-relaxed"
            placeholder={c.composer.hint}
          />
          {/* Файл вместо сообщения: голосовое, фото счёта, PDF — Жол прочитает */}
          <div className="flex flex-wrap items-center gap-2">
            <AttachButton
              onFile={onSupplierFile}
              disabled={busy || uploading || fileBusy}
              locale={locale}
            />
            <p className="text-xs text-ink-soft leading-snug min-w-0">
              {uploading || fileBusy ? fc.readingFile : dc.composerAttachLabel}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="text-xs text-ink-soft leading-snug min-w-0">{c.composer.hint}</p>
            <p className="text-xs text-ink-soft shrink-0">
              {c.composer.sourceLine}{" "}
              <span className="font-semibold text-ink">
                {extractSource === "model"
                  ? c.composer.sourceModel
                  : extractSource === "local"
                    ? c.composer.sourceLocal
                    : c.composer.sourceFixture}
              </span>
            </p>
          </div>
        </div>

        <div className="@container">
          {/* Партия */}
          <p className="kicker mb-2.5">{c.composer.groups.batch}</p>
          <div className="grid grid-cols-2 @min-[420px]:grid-cols-4 gap-x-3 gap-y-3 mb-4">
            <Field label={c.composer.fields.origin} className="col-span-2 @min-[420px]:col-span-2">
              <Segmented
                options={[
                  { id: "CN", label: c.composer.fields.originCN },
                  { id: "UZ", label: c.composer.fields.originUZ },
                ]}
                value={shipment.origin}
                onChange={(v) => patchShipment({ origin: v as Origin })}
              />
            </Field>
            <Field label={c.composer.fields.pieces}>
              <NumberInput
                value={shipment.pieces}
                onChange={(v) => patchShipment({ pieces: v })}
                min={1}
              />
            </Field>
            <Field label={c.composer.fields.kg}>
              <NumberInput
                value={shipment.chargeableKg}
                onChange={(v) => patchShipment({ chargeableKg: v })}
                min={1}
                step={0.5}
              />
            </Field>
            <Field label={c.composer.fields.volume}>
              <NumberInput
                value={shipment.volumeM3 ?? 0}
                onChange={(v) => patchShipment({ volumeM3: v > 0 ? v : null })}
                min={0}
                step={0.1}
              />
            </Field>
          </div>

          {/* Коммерческие условия: 2 колонки — «стоимость + валюта» в одну клетку
              не влезает в четыре, число сжималось до 28px */}
          <p className="kicker mb-2.5">{c.composer.groups.commercial}</p>
          <div className="grid grid-cols-2 gap-x-3 gap-y-3 mb-4">
            <Field label={`${c.composer.fields.value} · ${c.composer.fields.currency}`}>
              <div className="flex gap-1.5">
                <NumberInput
                  value={shipment.goodsValue}
                  onChange={(v) => patchShipment({ goodsValue: v, unitPrice: undefined })}
                  min={0}
                  className="flex-1 min-w-0"
                />
                <Select
                  value={shipment.currency}
                  onValueChange={(v) => patchShipment({ currency: v as CurrencyCode })}
                >
                  <SelectTrigger
                    className="w-[4.5rem] bg-background border-input h-10 text-xs shrink-0"
                    aria-label={c.composer.fields.currency}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-card border-line">
                    {CURRENCIES.map((cur) => (
                      <SelectItem key={cur} value={cur}>
                        {cur}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </Field>

            <Field label={c.composer.fields.incoterm}>
              <Select
                value={shipment.incoterm}
                onValueChange={(v) => patchShipment({ incoterm: v as Incoterm })}
              >
                <SelectTrigger className="w-full bg-background border-input h-10 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-card border-line">
                  {INCOTERMS.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.id} — {t.gloss}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            {isUz ? (
              <Field label={c.composer.fields.post}>
                <PostSelect
                  value={(shipment.uzPostId ?? "konysbayeva") as PostId}
                  onChange={(v) => patchShipment({ uzPostId: v })}
                />
              </Field>
            ) : (
              <Field label={c.composer.fields.margin}>
                <NumberInput
                  value={shipment.targetMarginPct}
                  onChange={(v) => patchShipment({ targetMarginPct: v })}
                  min={0}
                  max={200}
                  suffix="%"
                />
              </Field>
            )}

            <Field label={c.composer.fields.ceiling} hint={c.composer.fields.ceilingHint}>
              <NumberInput
                value={shipment.bazaarCeiling ?? 0}
                onChange={(v) => patchShipment({ bazaarCeiling: v > 0 ? v : null })}
                min={0}
              />
            </Field>

            {isUz && (
              <Field label={c.composer.fields.margin}>
                <NumberInput
                  value={shipment.targetMarginPct}
                  onChange={(v) => patchShipment({ targetMarginPct: v })}
                  min={0}
                  max={200}
                  suffix="%"
                />
              </Field>
            )}
          </div>

          {/* Происхождение и страховка */}
          <p className="kicker mb-2.5">{c.composer.groups.docs}</p>
          <div className="border-t border-line pt-3">
            <CertStateControl />
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-3">
              <ToggleRow
                label={c.composer.fields.insurance}
                state={shipment.insuranceOn ? "on" : "off"}
                checked={shipment.insuranceOn}
                onCheckedChange={(v) => patchShipment({ insuranceOn: v })}
              />
            </div>
          </div>
        </div>

        {/* Главная кнопка */}
        <Button
          onClick={computeShelf}
          className="mt-4 w-full h-12 bg-ink text-paper hover:bg-ink/90 text-[15px] font-semibold"
        >
          <Calculator className="size-4" /> {c.composer.calculate}
        </Button>

        {/* Предупреждение инкотерма */}
        {shipment.incoterm === "DAP" && (
          <p className="mt-3 text-[13px] text-risk border-l-2 border-risk pl-2.5 leading-snug">
            {c.composer.dapWarning}
          </p>
        )}
        {shipment.incoterm === "EXW" && (
          <p className="mt-3 text-[13px] text-ink-soft border-l-2 border-ink-soft pl-2.5 leading-snug">
            {c.composer.exwWarning}
          </p>
        )}

        {/* Дополнительно: каталог и последняя миля */}
        <Collapsible className="mt-3">
          <CollapsibleTrigger className="group flex items-center gap-1.5 text-[13px] text-ink-soft hover:text-ink">
            <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
            {c.composer.advanced}
            {selectedRow ? ` · ${selectedRow.nameRu} · ${selectedRow.tnved}` : ""}
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label={c.composer.fields.goods}>
                <Select
                  value={shipment.catalogRowId}
                  onValueChange={(v) => patchShipment({ catalogRowId: v })}
                >
                  <SelectTrigger className="w-full bg-background border-input h-10 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-card border-line max-h-72 jolda-scroll">
                    {CATALOG.map((row: CatalogRow) => (
                      <SelectItem key={row.id} value={row.id}>
                        {row.nameRu} · {row.tnved}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={c.composer.fields.lastMile}>
                <NumberInput
                  value={shipment.lastMileOverrideUsd ?? defaultLastMile(shipment)}
                  onChange={(v) => patchShipment({ lastMileOverrideUsd: v })}
                  min={0}
                  step={5}
                  suffix=" $"
                />
              </Field>
            </div>
            {selectedRow?.classificationProvisional && (
              <p className="mt-2 text-xs text-saffron leading-snug border-l-2 border-saffron pl-2.5">
                ⚠ {c.fork.provisional}: {selectedRow.classificationNote}
              </p>
            )}
            {story && (
              <p className="mt-2 text-xs text-ink-soft">Урок истории: {story.teaching}</p>
            )}
          </CollapsibleContent>
        </Collapsible>
      </div>

      {/* Подтверждение смены истории */}
      <AlertDialog open={pendingStory != null} onOpenChange={(o) => !o && setPendingStory(null)}>
        <AlertDialogContent className="bg-card border-line rounded-jolda max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base font-bold">{c.composer.switchConfirmTitle}</AlertDialogTitle>
            <AlertDialogDescription className="text-[13px] leading-relaxed">
              {c.composer.switchConfirmBody}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="h-10 text-[13px] border-line bg-transparent">
              {c.composer.switchConfirmNo}
            </AlertDialogCancel>
            <AlertDialogAction
              className="h-10 text-[13px] bg-ink text-paper hover:bg-ink/90"
              onClick={() => {
                if (pendingStory) {
                  loadStory(pendingStory);
                  setExtractSource("fixture");
                }
                setPendingStory(null);
              }}
            >
              {c.composer.switchConfirmYes}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** Трёхпозиционный контроль сертификата: нет / обещан / в руках и проверен. */
function CertStateControl() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const shipment = useJolda((s) => s.shipment);
  const patchShipment = useJolda((s) => s.patchShipment);
  const options: Array<{ id: "none" | "promised" | "verified"; label: string; hint: string; tone: string }> = [
    { id: "none", label: c.composer.fields.certNone, hint: c.composer.fields.certNone, tone: "" },
    { id: "promised", label: c.composer.fields.certPromised, hint: c.composer.fields.certPromised, tone: "text-saffron" },
    { id: "verified", label: c.composer.fields.certVerified, hint: c.composer.fields.certVerified, tone: "text-good" },
  ];
  return (
    <div className="grid gap-1.5">
      <span className="text-[13px] text-ink-soft leading-tight">{c.composer.fields.originCert}</span>
      <div
        className="flex border border-input rounded-md overflow-hidden h-10 bg-background max-w-xl"
        role="group"
        aria-label={c.composer.fields.originCert}
      >
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => patchShipment({ originCertState: o.id })}
            className={cn(
              "flex-1 text-xs font-medium transition-colors px-2 leading-tight",
              shipment.originCertState === o.id ? "bg-ink text-paper" : "hover:bg-accent text-ink-soft",
            )}
            aria-pressed={shipment.originCertState === o.id}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className={cn("text-xs leading-tight", options.find((o) => o.id === shipment.originCertState)?.tone ?? "text-ink-soft")}>
        {options.find((o) => o.id === shipment.originCertState)?.hint}
      </p>
    </div>
  );
}

function defaultLastMile(s: Shipment): number {
  // дефолты маршрутов: CN-RAIL 80, CN-TRUCK 40, UZ 25 — показываем средний для её случая
  if (s.lastMileOverrideUsd != null) return s.lastMileOverrideUsd;
  return s.origin === "CN" ? 40 : 25;
}

function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5 min-w-0", className)}>
      <Label className="text-[13px] text-ink-soft leading-tight">{label}</Label>
      {children}
      {hint && <span className="text-xs text-ink-soft leading-tight">{hint}</span>}
    </div>
  );
}

function NumberInput({
  value,
  onChange,
  min,
  max,
  step,
  suffix,
  className,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  className?: string;
}) {
  const [text, setText] = React.useState(String(value));
  React.useEffect(() => setText(String(value)), [value]);
  return (
    <div className={cn("relative", className)}>
      <Input
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value.replace(",", "."));
          if (Number.isFinite(n) && e.target.value.trim() !== "") {
            let v = n;
            if (min != null) v = Math.max(min, v);
            if (max != null) v = Math.min(max, v);
            onChange(v);
          }
        }}
        className="bg-background border-input h-10 text-sm tnum pr-9"
      />
      {suffix && (
        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-ink-soft pointer-events-none">
          {suffix}
        </span>
      )}
    </div>
  );
}

function Segmented({
  options,
  value,
  onChange,
}: {
  options: Array<{ id: string; label: string }>;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex border border-input rounded-md overflow-hidden h-10 bg-background">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={cn(
            "flex-1 text-[13px] font-medium transition-colors",
            value === o.id ? "bg-ink text-paper" : "hover:bg-accent",
          )}
          aria-pressed={value === o.id}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function ToggleRow({
  label,
  state,
  hint,
  checked,
  onCheckedChange,
}: {
  label: string;
  state: "on" | "off";
  hint?: string;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2.5 cursor-pointer select-none min-h-9">
      <Switch checked={checked} onCheckedChange={onCheckedChange} className="data-[state=checked]:bg-good" />
      <span className="text-sm">{label}</span>
      {hint && (
        <span className={state === "on" ? "text-good font-medium text-sm" : "text-risk font-medium text-sm"}>
          {hint}
        </span>
      )}
    </label>
  );
}

function PostSelect({
  value,
  onChange,
}: {
  value: PostId;
  onChange: (v: PostId) => void;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as PostId)}>
      <SelectTrigger className="w-full bg-background border-input h-10 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="bg-card border-line">
        <SelectItem value="konysbayeva">Б. Конысбаева / Яллама</SelectItem>
        <SelectItem value="kaplanbek">Капланбек / Навои</SelectItem>
      </SelectContent>
    </Select>
  );
}

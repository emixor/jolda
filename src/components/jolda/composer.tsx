"use client";
/**
 * Композер: истории, сообщение поставщика, поля, которые заполнил
 * извлекатель и которые она может поправить. Кнопка «Посчитать полку»
 * работает офлайн против каталога.
 */
import * as React from "react";
import {
  STORIES,
  deterministicExtract,
  CATALOG,
  getStory,
  type ExtractDraft,
} from "@/engine";
import type { CatalogRow, CurrencyCode, Incoterm, Origin, PostId, Shipment } from "@/engine/types";
import { useJolda } from "@/lib/store";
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
import { ChevronDown, Sparkles, PenLine } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";
import { computeLanded, formatKzt } from "@/engine";
import { Calculator } from "lucide-react";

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

  const applyDraft = (draft: ExtractDraft, source: "local" | "model") => {
    const patch: Partial<Shipment> = {};
    if (draft.origin) patch.origin = draft.origin;
    if (draft.pieces != null) patch.pieces = draft.pieces;
    if (draft.chargeableKg != null) patch.chargeableKg = draft.chargeableKg;
    if (draft.currency) patch.currency = draft.currency;
    if (draft.incoterm) patch.incoterm = draft.incoterm;
    if (draft.unitPrice != null) patch.unitPrice = draft.unitPrice;
    if (draft.goodsValue != null) patch.goodsValue = draft.goodsValue;
    if (draft.originCert != null) patch.originCert = draft.originCert;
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
      title: fields > 1 ? c.composer.parsed : "Извлекатель нашёл мало",
      description:
        fields > 1
          ? `${c.composer.readLocally}: ${Object.keys(draft).join(", ")}`
          : "Проверьте поля руками — сообщение нестандартное.",
    });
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

  /** Главная кнопка: разобрать сообщение, посчитать полку, показать её. Работает офлайн. */
  const computeShelf = () => {
    const story = getStory(storyId ?? "");
    if (story && messageText !== story.message) {
      const draft = deterministicExtract(messageText);
      applyDraft(draft, "local");
    }
    // Полка считается локальным движком — сеть не нужна.
    const state = useJolda.getState();
    const landed = computeLanded(state.shipment);
    const winner = landed.quotes.find((q) => q.isWinner);
    if (winner) {
      toast({
        title: `Полка: ${formatKzt(winner.shelfCostPerUnit)}/${landed.catalogRow.unitKind === "kg" ? "кг" : "шт"}`,
        description: `${c.verdicts[winner.verdict]} · ${winner.verdictReasonRu}`,
      });
    }
    document.getElementById("shelf-hero")?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const story = getStory(storyId ?? "");
  const selectedRow = CATALOG.find((r) => r.id === shipment.catalogRowId);
  const isUz = shipment.origin === "UZ";

  return (
    <section aria-label={c.composer.title}>
      <SectionTitle
        right={
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px] border-line bg-transparent hover:bg-accent"
              onClick={parseLocally}
            >
              <PenLine className="size-3" /> {c.composer.readLocally}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px] border-line bg-transparent hover:bg-accent"
              onClick={parseWithModel}
              disabled={busy}
            >
              <Sparkles className="size-3" /> {c.composer.readByModel}
            </Button>
          </div>
        }
      >
        {c.composer.title}
      </SectionTitle>

      <div className="bg-card border border-line rounded-jolda p-4">
        {/* Истории */}
        <div className="flex flex-wrap gap-1.5 mb-3" role="group" aria-label={c.composer.storiesLabel}>
          {STORIES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                loadStory(s.id);
                setExtractSource("fixture");
              }}
              className={cn(
                "px-3 h-8 rounded-full text-xs font-medium border transition-colors",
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
        <div className="grid gap-1.5 mb-3">
          <Label htmlFor="supplier-msg" className="sr-only">
            {c.composer.title}
          </Label>
          <Textarea
            id="supplier-msg"
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            className="bg-background border-input min-h-24 text-[13px] leading-relaxed"
            placeholder={c.composer.hint}
          />
          <p className="text-[11px] text-ink-soft">{c.composer.hint}</p>
        </div>

        {/* Поля */}
        <div className="grid grid-cols-2 md:grid-cols-3 gap-x-3 gap-y-3">
          <Field label={c.composer.fields.origin}>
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
              step="0.5"
            />
          </Field>

          <Field label={`${c.composer.fields.value} · ${c.composer.fields.currency}`}>
            <div className="flex gap-1.5">
              <NumberInput
                value={shipment.goodsValue}
                onChange={(v) => patchShipment({ goodsValue: v, unitPrice: undefined })}
                min={0}
                className="flex-1"
              />
              <Select
                value={shipment.currency}
                onValueChange={(v) => patchShipment({ currency: v as CurrencyCode })}
              >
                <SelectTrigger className="w-20 bg-background border-input h-9 text-xs">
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

          <Field label={`${c.composer.fields.incoterm}`}>
            <Select
              value={shipment.incoterm}
              onValueChange={(v) => patchShipment({ incoterm: v as Incoterm })}
            >
              <SelectTrigger className="bg-background border-input h-9 text-xs">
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

        {/* Переключатели */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-3 pt-3 border-t border-line">
          <ToggleRow
            label={c.composer.fields.originCert}
            state={
              shipment.originCert ? "on" : "off"
            }
            hint={shipment.originCert ? c.composer.certOn : c.composer.certOff}
            checked={shipment.originCert}
            onCheckedChange={(v) => patchShipment({ originCert: v })}
          />
          <ToggleRow
            label={c.composer.fields.insurance}
            state={shipment.insuranceOn ? "on" : "off"}
            checked={shipment.insuranceOn}
            onCheckedChange={(v) => patchShipment({ insuranceOn: v })}
          />
        </div>

        {/* Главная кнопка */}
        <Button
          onClick={computeShelf}
          className="mt-3 w-full h-11 bg-ink text-paper hover:bg-ink/90 text-sm font-semibold"
        >
          <Calculator className="size-4" /> {c.composer.calculate}
        </Button>

        {/* Предупреждение инкотерма */}
        {shipment.incoterm === "DAP" && (
          <p className="mt-3 text-xs text-risk border-l-2 border-risk pl-2.5">
            {c.composer.dapWarning}
          </p>
        )}
        {shipment.incoterm === "EXW" && (
          <p className="mt-3 text-xs text-ink-soft border-l-2 border-ink-soft pl-2.5">
            {c.composer.exwWarning}
          </p>
        )}

        {/* Дополнительно: каталог и последняя миля */}
        <Collapsible className="mt-3">
          <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-ink-soft hover:text-ink">
            <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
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
                  <SelectTrigger className="bg-background border-input h-9 text-xs">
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
                  step="5"
                />
              </Field>
            </div>
            {story && (
              <p className="mt-2 text-[11px] text-ink-soft">
                Урок истории: {story.teaching}
              </p>
            )}
          </CollapsibleContent>
        </Collapsible>
      </div>
    </section>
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
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label className="text-[11px] text-ink-soft leading-tight">{label}</Label>
      {children}
      {hint && <span className="text-[10px] text-ink-soft/80 leading-tight">{hint}</span>}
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
        className="bg-background border-input h-9 text-sm tnum pr-8"
      />
      {suffix && (
        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-ink-soft">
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
    <div className="flex border border-input rounded-md overflow-hidden h-9 bg-background">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={cn(
            "flex-1 text-xs font-medium transition-colors",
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
    <label className="flex items-center gap-2 cursor-pointer select-none">
      <Switch checked={checked} onCheckedChange={onCheckedChange} className="data-[state=checked]:bg-good" />
      <span className="text-xs">
        {label}
        {hint && (
          <>
            {" — "}
            <span className={state === "on" ? "text-good font-medium" : "text-risk font-medium"}>
              {hint}
            </span>
          </>
        )}
      </span>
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
      <SelectTrigger className="bg-background border-input h-9 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="bg-card border-line">
        <SelectItem value="konysbayeva">Б. Конысбаева / Яллама</SelectItem>
        <SelectItem value="kaplanbek">Капланбек / Навои</SelectItem>
      </SelectContent>
    </Select>
  );
}

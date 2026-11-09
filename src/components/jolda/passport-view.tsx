"use client";
/**
 * Паспорт груза — вкладка «Паспорт»: хеш-цепочка событий обещания.
 *
 * Что видит пользователь:
 *  - вертикальная лента событий (seq, тип, время, payload, хеши);
 *  - вердикт цепочки: ЦЕЛА (голова + HMAC) или СЛОМАНА (где и почему);
 *  - действия: проверка, демо-подделка записи, экспорт JSON, добавление
 *    событий (документы, вес, фото с хешем заметки, заметка).
 *
 * Демо-подделка сознательно показана как DEMO: это симуляция злодея,
 * правящего базу в обход API. Хеш цепочки такое ловит — в этом соль фичи.
 * Payload событий — только клиентские факты: ни полки, ни маржи, ни курсов.
 */
import * as React from "react";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { SectionTitle, PageTitle } from "./bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  Lock,
  FileCheck2,
  Weight,
  Camera,
  StickyNote,
  ShieldCheck,
  ShieldX,
  Download,
  Bug,
  SearchCheck,
  Snowflake,
} from "lucide-react";
import {
  fingerprint,
  formatKzt,
  formatNum,
  passportExport,
  PASSPORT_EVENT_LABELS_RU,
} from "@/engine";
import type { PassportEvent, PassportEventType, ChainVerification } from "@/engine";

interface ChainData {
  events: PassportEvent[];
  verification: ChainVerification;
  headSignature: string | null;
}

interface PassportApiResponse {
  ok: boolean;
  events?: PassportEvent[];
  verification?: ChainVerification;
  headSignature?: string | null;
}

type ChainStatus = "idle" | "loading" | "ok" | "empty" | "error";
type AddMode = "docs" | "weight" | "photo" | "note";

/** Ключи payload, которые показываем деньгами. */
const MONEY_KEYS = new Set(["clientPriceKzt", "netShiftedKzt", "dutyGapKzt"]);

/** Порядок строк: сначала самое разговорное, потом детали. */
const PRIORITY_KEYS = [
  "clientPriceKzt",
  "tnved",
  "pieces",
  "docs",
  "kg",
  "note",
  "text",
  "noteHash",
  "flagCodes",
  "netShiftedKzt",
  "dutyGapKzt",
  "includedRu",
  "fingerprint",
  "version",
  "publicId",
];

interface PayloadLine {
  label: string;
  value: string;
  tnum: boolean;
}

/** 2–4 строки ключевых фактов из payload. Не-JSON payload — след подделки. */
function payloadLines(
  payload: string,
  labels: Record<string, string>,
  units: { kg: string; days: string },
): { lines: PayloadLine[]; corrupted: boolean } {
  let obj: Record<string, unknown> | null = null;
  try {
    const v: unknown = JSON.parse(payload);
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      obj = v as Record<string, unknown>;
    }
  } catch {
    /* payload больше не парсится — так выглядит правка задним числом */
  }
  if (!obj) return { lines: [], corrupted: true };

  const out: PayloadLine[] = [];
  const push = (label: string, value: string, tnum = false) => {
    if (out.length < 4) out.push({ label, value, tnum });
  };

  // Окно прихода — одной строкой «12–18 дн.», а не двумя полями.
  const low = obj.arrivalLowDays;
  const high = obj.arrivalHighDays;
  if (typeof low === "number" && typeof high === "number") {
    push(labels.arrivalDays ?? "Приход", `${low}–${high} ${units.days}`, true);
  }

  const rest = Object.keys(obj).filter(
    (k) => k !== "arrivalLowDays" && k !== "arrivalHighDays",
  );
  const ordered = [
    ...PRIORITY_KEYS.filter((k) => rest.includes(k)),
    ...rest.filter((k) => !PRIORITY_KEYS.includes(k)),
  ];
  for (const k of ordered) {
    if (out.length >= 4) break;
    const v = obj[k];
    if (v === null || v === undefined) continue;
    const label = labels[k] ?? k;
    if (MONEY_KEYS.has(k) && typeof v === "number") {
      push(label, formatKzt(v), true);
    } else if (k === "kg" && typeof v === "number") {
      push(label, `${formatNum(v)} ${units.kg}`, true);
    } else if (typeof v === "number") {
      push(label, String(v), true);
    } else if (Array.isArray(v)) {
      push(label, v.map(String).join(", "));
    } else if (typeof v === "string") {
      push(label, v);
    } else {
      push(label, JSON.stringify(v));
    }
  }
  return { lines: out, corrupted: false };
}

/** Значки для кнопок добавления событий. */
const ADD_ICONS: Record<AddMode, React.ComponentType<{ className?: string }>> = {
  docs: FileCheck2,
  weight: Weight,
  photo: Camera,
  note: StickyNote,
};

const ADD_TYPES: Record<AddMode, PassportEventType> = {
  docs: "DOCS_CONFIRMED",
  weight: "WEIGHT_DECLARED",
  photo: "PHOTO_HASHED",
  note: "NOTE",
};

export function PassportView() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const promises = useJolda((s) => s.promises);
  const lastPromisePublicId = useJolda((s) => s.lastPromisePublicId);
  const setView = useJolda((s) => s.setView);

  const [selected, setSelected] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<ChainStatus>("idle");
  const [chain, setChain] = React.useState<ChainData | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [addOpen, setAddOpen] = React.useState(false);
  const [addMode, setAddMode] = React.useState<AddMode | null>(null);
  const [kgValue, setKgValue] = React.useState("");
  const [photoValue, setPhotoValue] = React.useState("");
  const [noteValue, setNoteValue] = React.useState("");

  const dateLocale = locale === "kz" ? "kk-KZ" : locale === "en" ? "en-GB" : "ru-RU";
  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleString(dateLocale, {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });

  const load = React.useCallback(async (id: string) => {
    setStatus("loading");
    try {
      const res = await fetch(`/api/passport/${encodeURIComponent(id)}`);
      const data = (await res.json()) as PassportApiResponse;
      if (res.ok && data.ok && data.events && data.verification) {
        setChain({
          events: data.events,
          verification: data.verification,
          headSignature: data.headSignature ?? null,
        });
        setStatus("ok");
      } else {
        setChain(null);
        setStatus("empty");
      }
    } catch {
      setChain(null);
      setStatus("error");
    }
  }, []);

  // Автовыбор: последнее замороженное обещание (или первое из списка).
  React.useEffect(() => {
    if (selected || promises.length === 0) return;
    setSelected(
      lastPromisePublicId && promises.some((p) => p.publicId === lastPromisePublicId)
        ? lastPromisePublicId
        : promises[0].publicId,
    );
  }, [promises, selected, lastPromisePublicId]);

  // Выбранное исчезло из архива — переходим к следующему.
  React.useEffect(() => {
    if (promises.length === 0) {
      setSelected(null);
      setChain(null);
      setStatus("idle");
    } else if (selected && !promises.some((p) => p.publicId === selected)) {
      setSelected(promises[0].publicId);
    }
  }, [promises, selected]);

  React.useEffect(() => {
    if (!selected) return;
    void load(selected);
  }, [selected, load]);

  /** Добавить событие в цепочку (POST + перезагрузка для свежей подписи головы). */
  const postEvent = React.useCallback(
    async (type: PassportEventType, payload: Record<string, unknown>) => {
      if (!selected) return;
      setBusy(true);
      try {
        const res = await fetch("/api/passport/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ promisePublicId: selected, type, payload }),
        });
        if (!res.ok) throw new Error("append failed");
        toast({ title: c.passportView.addedToast });
        setAddMode(null);
        setKgValue("");
        setPhotoValue("");
        setNoteValue("");
        await load(selected);
      } catch {
        toast({ title: c.passportView.addFailToast });
      } finally {
        setBusy(false);
      }
    },
    [selected, c.passportView.addedToast, c.passportView.addFailToast, load],
  );

  /** ДЕМО: правка события в базе в обход API — цепочка обязана это поймать. */
  const runTamperDemo = async () => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/passport/tamper", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ promisePublicId: selected }),
      });
      if (!res.ok) throw new Error("tamper failed");
      toast({ title: c.passportView.tamperDone });
      await load(selected);
    } catch {
      toast({ title: c.passportView.tamperFail });
    } finally {
      setBusy(false);
    }
  };

  /** Оффлайн-паспорт: JSON с событиями, головой и инструкцией проверки. */
  const downloadJson = () => {
    if (!chain || !selected) return;
    const json = passportExport(selected, chain.events, chain.headSignature);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `jolda-passport-${selected}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast({ title: c.passportView.exportedToast });
  };

  const kg = Number(kgValue.replace(",", "."));
  const kgValid = Number.isFinite(kg) && kg > 0 && kg <= 100_000;
  const labels = c.passportView.payloadLabels as Record<string, string>;
  const units = { kg: c.passportView.kgUnit, days: c.passportView.daysUnit };

  const eventLabel = (t: PassportEventType) =>
    c.passportView.eventTypes[t] ?? PASSPORT_EVENT_LABELS_RU[t];

  /* ---------- Рендер ---------- */

  if (promises.length === 0) {
    return (
      <div className="max-w-xl">
        <PageTitle>{c.passportView.title}</PageTitle>
        <div className="bg-card border border-dashed border-line rounded-jolda p-4">
          <p className="text-sm text-ink-soft leading-relaxed">{c.passportView.empty}</p>
          <Button
            onClick={() => setView("desk")}
            className="mt-3 h-10 bg-ink text-paper hover:bg-ink/90 text-[13px] font-semibold"
          >
            <Snowflake className="size-4" /> {c.passportView.toDesk}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto">
      <PageTitle
        lead={c.passportView.lead}
        right={<span className="stamp">SHA-256</span>}
      >
        {c.passportView.title}
      </PageTitle>

      {/* Честная оговорка: целостность ≠ истинность, время — серверное */}
      <p className="mt-3 flex items-start gap-2 border border-line border-dashed bg-card rounded-jolda p-3 text-xs text-ink-soft leading-relaxed">
        <ShieldCheck className="size-3.5 text-saffron shrink-0 mt-0.5" aria-hidden />
        {c.passportView.limitsNote}
      </p>

      {/* Выбор обещания */}
      <section className="mt-4" aria-label={c.passportView.pickPromise}>
        <p className="text-xs text-ink-soft mb-1.5">{c.passportView.pickHint}</p>
        <div className="flex flex-wrap gap-1.5" role="group">
          {promises.map((p) => (
            <button
              key={p.publicId}
              type="button"
              onClick={() => setSelected(p.publicId)}
              aria-pressed={selected === p.publicId}
              className={cn(
                "h-8 px-3 rounded-md border text-xs font-medium transition-colors max-w-full",
                selected === p.publicId
                  ? "bg-ink text-paper border-ink"
                  : "border-line bg-card hover:bg-accent",
              )}
            >
              <span className="tnum">{p.publicId}</span>
              <span className="hidden sm:inline text-ink-soft"> · {p.catalogRow.nameRu}</span>
              <span className="text-ink-soft" aria-hidden>
                {" "}
                ·{" "}
              </span>
              <span className="tnum text-ink-soft">
                {new Date(p.createdAtIso).toLocaleDateString(dateLocale, {
                  day: "numeric",
                  month: "short",
                })}
              </span>
            </button>
          ))}
        </div>
      </section>

      {selected && (
        <section className="mt-4" aria-label={c.passportView.chain}>
          {status === "loading" && (
            <div className="space-y-2" aria-busy="true" aria-label={c.common.loading}>
              <div className="h-12 bg-accent animate-pulse rounded-jolda" />
              <div className="h-28 bg-accent animate-pulse rounded-jolda" />
              <div className="h-28 bg-accent animate-pulse rounded-jolda" />
            </div>
          )}

          {status === "error" && (
            <div className="bg-card border border-line rounded-jolda p-4">
              <p className="text-sm text-ink-soft">{c.passportView.loadFail}</p>
              <Button
                variant="outline"
                onClick={() => void load(selected)}
                className="mt-3 h-9 border-line bg-transparent hover:bg-accent text-xs"
              >
                <SearchCheck className="size-3.5" /> {c.passportView.verify}
              </Button>
            </div>
          )}

          {status === "empty" && (
            <div className="bg-card border border-dashed border-line rounded-jolda p-4">
              <p className="text-sm font-semibold">{c.passportView.noEvents}</p>
              <p className="text-xs text-ink-soft leading-relaxed mt-1">
                {c.passportView.noEventsHint}
              </p>
              <div className="mt-3 grid gap-1.5 max-w-md">
                <Label htmlFor="passport-first-note" className="text-xs text-ink-soft">
                  {c.passportView.noteLabel}
                </Label>
                <Input
                  id="passport-first-note"
                  value={noteValue}
                  onChange={(e) => setNoteValue(e.target.value)}
                  placeholder={c.passportView.firstNotePlaceholder}
                  className="bg-background border-input h-9 text-sm"
                  maxLength={200}
                />
                <Button
                  disabled={busy || noteValue.trim().length === 0}
                  onClick={() => void postEvent("NOTE", { text: noteValue.trim() })}
                  className="mt-1 h-9 bg-ink text-paper hover:bg-ink/90 text-xs font-semibold w-fit"
                >
                  <StickyNote className="size-3.5" /> {c.passportView.addFirstNote}
                </Button>
              </div>
            </div>
          )}

          {status === "ok" && chain && (
            <>
              {/* Вердикт цепочки */}
              {chain.verification.intact ? (
                <div className="rounded-jolda border border-good bg-good-soft p-3 flex items-start gap-2.5">
                  <ShieldCheck className="size-4 text-good shrink-0 mt-0.5" aria-hidden />
                  <div className="min-w-0">
                    <p className="text-xs font-bold tracking-wide text-good">
                      {c.passportView.verified}
                    </p>
                    <p className="mt-1 text-[11px] text-ink-soft break-all tnum" title={chain.verification.headHash ?? ""}>
                      {c.passportView.headHash}: {chain.verification.headHash?.slice(0, 20)}…
                    </p>
                    {chain.headSignature && (
                      <p
                        className="text-[11px] text-ink-soft break-all tnum"
                        title={chain.headSignature}
                      >
                        {c.passportView.hmacLine}: {chain.headSignature.slice(0, 24)}…
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-jolda border border-risk bg-risk-soft p-3 flex items-start gap-2.5">
                  <ShieldX className="size-4 text-risk shrink-0 mt-0.5" aria-hidden />
                  <div className="min-w-0">
                    <p className="text-xs font-bold tracking-wide text-risk">
                      {c.passportView.broken}
                    </p>
                    {chain.verification.breakReasonRu && (
                      <p className="mt-1 text-xs text-ink leading-snug">
                        {chain.verification.breakReasonRu}
                      </p>
                    )}
                    {chain.verification.firstBreakSeq != null && (
                      <p className="mt-0.5 text-xs font-semibold tnum">
                        {c.passportView.breakAt}: №{chain.verification.firstBreakSeq}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Действия */}
              <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={c.passportView.chain}>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void load(selected)}
                  className="h-9 border-line bg-transparent hover:bg-accent text-xs"
                >
                  <SearchCheck className="size-3.5" /> {c.passportView.verify}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={downloadJson}
                  className="h-9 border-line bg-transparent hover:bg-accent text-xs"
                >
                  <Download className="size-3.5" /> {c.passportView.export}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void runTamperDemo()}
                  className="h-9 border-line bg-transparent hover:bg-risk-soft hover:border-risk/60 text-xs text-risk gap-1.5"
                  title={c.passportView.tamperHint}
                >
                  <Bug className="size-3.5" /> {c.passportView.tamperDemo}
                  <span className="stamp !text-[8px] !px-1 !py-0" aria-hidden>
                    DEMO
                  </span>
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setAddOpen((o) => !o);
                    setAddMode(null);
                  }}
                  aria-expanded={addOpen}
                  className="h-9 border-line bg-transparent hover:bg-accent text-xs"
                >
                  <StickyNote className="size-3.5" /> {c.passportView.addEvent}
                </Button>
              </div>

              {/* Добавление события */}
              {addOpen && (
                <div className="mt-2 bg-card border border-line rounded-jolda p-3.5">
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label={c.passportView.addEvent}>
                    {(Object.keys(ADD_TYPES) as AddMode[]).map((m) => {
                      const Icon = ADD_ICONS[m];
                      const active = addMode === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            setAddMode(active ? null : m);
                            if (m === "docs" && !active) {
                              void postEvent("DOCS_CONFIRMED", {
                                docs: ["инвойс", "упаковочный лист"],
                              });
                            }
                          }}
                          aria-pressed={active}
                          className={cn(
                            "h-8 px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors",
                            active
                              ? "bg-ink text-paper border-ink"
                              : "border-line bg-background hover:bg-accent",
                          )}
                        >
                          <Icon className="size-3.5" /> {eventLabel(ADD_TYPES[m])}
                        </button>
                      );
                    })}
                  </div>

                  {addMode === "weight" && (
                    <div className="mt-3 grid gap-1.5 max-w-xs">
                      <Label htmlFor="passport-kg" className="text-xs text-ink-soft">
                        {c.passportView.weightLabel}
                      </Label>
                      <div className="flex gap-2">
                        <Input
                          id="passport-kg"
                          inputMode="decimal"
                          value={kgValue}
                          onChange={(e) => setKgValue(e.target.value)}
                          className="bg-background border-input h-9 tnum w-28"
                          maxLength={10}
                        />
                        <Button
                          disabled={busy || !kgValid}
                          onClick={() => void postEvent("WEIGHT_DECLARED", { kg })}
                          className="h-9 bg-ink text-paper hover:bg-ink/90 text-xs font-semibold"
                        >
                          {c.passportView.addEvent}
                        </Button>
                      </div>
                    </div>
                  )}

                  {addMode === "photo" && (
                    <div className="mt-3 grid gap-1.5 max-w-md">
                      <Label htmlFor="passport-photo" className="text-xs text-ink-soft">
                        {c.passportView.photoLabel}
                      </Label>
                      <Input
                        id="passport-photo"
                        value={photoValue}
                        onChange={(e) => setPhotoValue(e.target.value)}
                        className="bg-background border-input h-9 text-sm"
                        maxLength={200}
                      />
                      <p className="text-[11px] text-ink-soft tnum break-all">
                        noteHash: {photoValue ? fingerprint(photoValue) : "—"}
                      </p>
                      <Button
                        disabled={busy || photoValue.trim().length === 0}
                        onClick={() =>
                          void postEvent("PHOTO_HASHED", {
                            note: photoValue.trim(),
                            noteHash: fingerprint(photoValue),
                          })
                        }
                        className="h-9 bg-ink text-paper hover:bg-ink/90 text-xs font-semibold w-fit"
                      >
                        {c.passportView.addEvent}
                      </Button>
                    </div>
                  )}

                  {addMode === "note" && (
                    <div className="mt-3 grid gap-1.5 max-w-md">
                      <Label htmlFor="passport-note" className="text-xs text-ink-soft">
                        {c.passportView.noteLabel}
                      </Label>
                      <Input
                        id="passport-note"
                        value={noteValue}
                        onChange={(e) => setNoteValue(e.target.value)}
                        className="bg-background border-input h-9 text-sm"
                        maxLength={200}
                      />
                      <Button
                        disabled={busy || noteValue.trim().length === 0}
                        onClick={() => void postEvent("NOTE", { text: noteValue.trim() })}
                        className="h-9 bg-ink text-paper hover:bg-ink/90 text-xs font-semibold w-fit"
                      >
                        {c.passportView.addEvent}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* Лента событий */}
              <SectionTitle
                className="mt-4"
                right={
                  <span className="text-xs text-ink-soft tnum normal-case font-normal">
                    {c.passportView.lengthLabel}: {chain.events.length}
                  </span>
                }
              >
                {c.passportView.chain}
              </SectionTitle>
              <ol className="relative max-h-96 overflow-y-auto jolda-scroll pr-1" aria-label={c.passportView.chain}>
                {chain.events.map((e, i) => {
                  const brokenFrom =
                    !chain.verification.intact && chain.verification.firstBreakSeq != null
                      ? chain.verification.firstBreakSeq
                      : null;
                  const isBroken = brokenFrom != null && e.seq >= brokenFrom;
                  const parsed = payloadLines(e.payload, labels, units);
                  return (
                    <li key={e.seq} className="relative pl-10 pb-4 last:pb-0 rise-in">
                      {i < chain.events.length - 1 && (
                        <span
                          aria-hidden
                          className={cn(
                            "absolute left-[15px] top-10 bottom-0 w-px",
                            isBroken ? "bg-risk/50" : "bg-line",
                          )}
                        />
                      )}
                      <span
                        aria-hidden
                        className={cn(
                          "absolute left-0 top-1.5 size-8 rounded-full border flex items-center justify-center bg-card",
                          isBroken ? "border-risk text-risk" : "border-line text-ink-soft",
                        )}
                      >
                        <Lock className="size-3.5" />
                      </span>
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="stamp tnum">№{e.seq}</span>
                        <span className="text-sm font-semibold">{eventLabel(e.type)}</span>
                        <span className="text-xs text-ink-soft tnum">{fmtDate(e.createdAtIso)}</span>
                      </div>

                      {parsed.corrupted ? (
                        <p className="mt-1.5 text-xs text-risk font-mono break-all leading-snug">
                          {e.payload}
                        </p>
                      ) : (
                        <dl className="mt-1.5 space-y-0.5">
                          {parsed.lines.map((l) => (
                            <div key={l.label} className="flex gap-1.5 text-xs leading-snug">
                              <dt className="text-ink-soft shrink-0">{l.label}:</dt>
                              <dd className={cn("min-w-0 break-words", l.tnum && "tnum")}>
                                {l.value}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      )}

                      <p
                        className="mt-1.5 text-[11px] leading-relaxed font-mono break-all"
                        title={`${e.prevHash} → ${e.hash}`}
                      >
                        <span className={isBroken ? "text-risk font-semibold" : "text-ink-soft"}>
                          hash {e.hash.slice(0, 10)}…
                        </span>
                        {" · "}
                        <span className="text-ink-soft">
                          prev{" "}
                          {e.prevHash === "" ? "генезис" : `${e.prevHash.slice(0, 10)}…`}
                        </span>
                      </p>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </section>
      )}
    </div>
  );
}

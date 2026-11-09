"use client";
/**
 * Погода коридоров: три поста + терминальная вилка Достыка + лента отчётов
 * людей. Дата видна всегда, и у каждой даты — свой смысл (наблюдение
 * против «режима работы поста»): чип источника показывает, ЧТО это за дата.
 * Не телеметрия — сводка по открытым сообщениям и слово водителей.
 *
 * Адаптив: контейнерные запросы, а не вьюпорт — полоса живёт в узкой
 * колонке Стола, и вьюпортные `sm:` врали. Карточка — вертикальная
 * стопка: имя не спорит с числом, число не обрезается.
 */
import * as React from "react";
import { CORRIDORS, ASSUMPTIONS, formatKzt, FX_FALLBACK_USD_KZT } from "@/engine";
import { useLiveFx } from "@/lib/use-live-fx";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { RawSourceChip, SectionTitle } from "./bits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import { UserRound } from "lucide-react";

const STRAIN_DOT: Record<string, string> = {
  high: "bg-risk",
  moderate: "bg-saffron",
  closed: "bg-ink-soft",
  model: "bg-saffron",
};

interface QueueReport {
  postId: string;
  hours: number;
  reporter: string;
  note?: string | null;
  observedAt: string;
}

export function WeatherStrip() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const [reportOpen, setReportOpen] = React.useState(false);
  const [reports, setReports] = React.useState<QueueReport[]>([]);

  const loadReports = React.useCallback(() => {
    fetch("/api/reports")
      .then((r) => (r.ok ? r.json() : { reports: [] }))
      .then((d) => setReports(d.reports ?? []))
      .catch(() => setReports([]));
  }, []);

  React.useEffect(() => {
    loadReports();
  }, [loadReports]);

  const konysbayeva = CORRIDORS.posts.find((p) => p.id === "konysbayeva")!;
  const kaplanbek = CORRIDORS.posts.find((p) => p.id === "kaplanbek")!;
  const dostyk = CORRIDORS.posts.find((p) => p.id === "dostyk")!;

  return (
    <section aria-label={c.weather.title} className="mb-6">
      <SectionTitle
        right={
          <span className="text-xs text-ink-soft normal-case font-normal leading-snug max-w-[16rem] text-right">
            {c.weather.asOf}
          </span>
        }
      >
        {c.weather.title}
      </SectionTitle>

      {/* Контейнерный запрос: ширина колонки решает, а не вьюпорт */}
      <div className="@container">
        <div className="grid grid-cols-1 @min-[280px]:grid-cols-2 @min-[440px]:grid-cols-3 gap-2">
          <PostCard
            name={konysbayeva.name}
            strainKey="high"
            strainLabel={c.weather.strain.high}
            main={`${konysbayeva.queueHoursRange![0]}–${konysbayeva.queueHoursRange![1]} ${c.weather.hours}`}
            sub={c.weather.queue}
            sourceId="spot-uz-queue"
            sourceText={`${c.weather.observed} 03.11.2026`}
          />
          <PostCard
            name={kaplanbek.name}
            strainKey="moderate"
            strainLabel={c.weather.strain.moderate}
            main={`${kaplanbek.queueHoursRange![0]}–${kaplanbek.queueHoursRange![1]} ${c.weather.hours}`}
            sub={c.weather.queue}
            sourceId="kgd-kaplanbek"
            sourceText={`${c.weather.regime} с 01.2025`}
          />
          <PostCard
            name={dostyk.name}
            strainKey="high"
            strainLabel={c.weather.strain.high}
            main={`$${dostyk.spreadUsd![0]}–$${dostyk.spreadUsd![1]}`}
            sub={c.weather.terminalSpread}
            sourceId="dostyk-lottery"
            sourceText={`${c.weather.observed} 04.11.2026`}
          />
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="text-xs text-ink-soft leading-snug min-w-0 flex-1">
          {konysbayeva.caveat} <RawSourceChip sourceId="spot-uz-queue" />
        </p>
        <Button
          variant="outline"
          size="sm"
          className="h-9 text-[13px] border-line bg-transparent hover:bg-accent shrink-0"
          onClick={() => setReportOpen(true)}
        >
          {c.weather.report}
        </Button>
      </div>

      {/* Живой курс НБК: одна строка правды против допущения 453 */}
      <LiveFxLine />

      {/* Лента отчётов людей: имя, часы, время — как обещал тост */}
      {reports.length > 0 && (
        <div className="mt-2 bg-paper-deep/40 border border-line rounded-jolda px-3 py-2.5">
          <p className="kicker !text-[11px] flex items-center gap-1.5">
            <UserRound className="size-3.5" aria-hidden /> {c.weather.reportsTitle}
          </p>
          <ul className="mt-1.5 space-y-1">
            {reports.slice(0, 3).map((r, i) => (
              <li key={i} className="text-[13px] text-ink-soft leading-snug">
                <span className="font-semibold text-ink tnum">
                  {r.hours} {c.weather.hours}
                </span>{" "}
                · {r.reporter} ·{" "}
                {new Date(r.observedAt).toLocaleString(locale === "en" ? "en-GB" : "ru-RU", {
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                {r.postId === "kaplanbek"
                  ? ` · ${c.weather.postKaplanbek}`
                  : ` · ${c.weather.postKonysbayeva}`}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-ink-soft">{c.weather.reportsNote}</p>
        </div>
      )}

      <QueueReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        onSaved={loadReports}
      />
    </section>
  );
}

function PostCard({
  name,
  strainKey,
  strainLabel,
  main,
  sub,
  sourceId,
  sourceText,
}: {
  name: string;
  strainKey: string;
  strainLabel: string;
  main: string;
  sub: string;
  sourceId: string;
  sourceText: string;
}) {
  return (
    <div className="bg-card border border-line rounded-jolda px-3 py-2.5 flex flex-col gap-1 rise-in min-w-0">
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${STRAIN_DOT[strainKey] ?? "bg-ink-soft"}`}
          aria-hidden
        />
        <p className="text-[13px] font-semibold leading-snug">{name}</p>
      </div>
      <p className="text-xs text-ink-soft leading-snug">{strainLabel}</p>
      <p className="text-lg font-bold tnum leading-tight mt-0.5">{main}</p>
      <p className="text-xs text-ink-soft leading-snug">
        {sub} <RawSourceChip sourceId={sourceId} text={sourceText} />
      </p>
    </div>
  );
}

/**
 * Живая строка курса: НБК против допущения. Фолбэк честно помечен —
 * это не биржа, это курс-допущение с датой. Дрейф — против заморозки
 * обещаний (±2%), не против «настроения».
 */
function LiveFxLine() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const { live, loading } = useLiveFx();
  if (loading) {
    return (
      <div className="mt-2 bg-paper-deep/40 border border-line rounded-jolda px-3 py-2.5 text-[13px] text-ink-soft">
        {c.weather.fx.loading}
      </div>
    );
  }
  const isNbk = live?.source === "nbk";
  const drift =
    live && FX_FALLBACK_USD_KZT > 0
      ? ((live.usdKzt - FX_FALLBACK_USD_KZT) / FX_FALLBACK_USD_KZT) * 100
      : 0;
  const driftTxt = `${drift > 0 ? "+" : ""}${drift.toFixed(1).replace(".", locale === "en" ? "." : ",")}%`;
  return (
    <div className="mt-2 bg-paper-deep/40 border border-line rounded-jolda px-3 py-2.5">
      <p className="kicker !text-[11px] flex items-center gap-1.5">
        {c.weather.fx.title} · {isNbk ? c.weather.fx.nbkToday : c.weather.fx.assumption}
      </p>
      <p className="text-[13px] leading-snug mt-1">
        <span className="font-semibold tnum text-ink text-base">
          {live ? live.usdKzt.toLocaleString("ru-RU", { maximumFractionDigits: 2 }) : "453"}{" "}
          {c.weather.fx.perUsd}
        </span>{" "}
        {isNbk ? (
          <>
            · {driftTxt} {c.weather.fx.driftTo} {FX_FALLBACK_USD_KZT} ·{" "}
            <span className="text-good font-semibold">{c.weather.fx.liveTape}</span>
          </>
        ) : (
          <span className="text-ink-soft">· {c.weather.fx.fallbackNote}</span>
        )}{" "}
        <RawSourceChip sourceId="nbk-rates" text={isNbk ? "RSS НБК" : c.weather.fx.assumption} />
      </p>
      <p className="mt-1.5 text-xs text-ink-soft leading-snug">
        {c.weather.fx.calcNote.replace("{fx}", String(FX_FALLBACK_USD_KZT))}
      </p>
    </div>
  );
}

/**
 * Сообщение об очереди: имя, часы, заметка. Уходит в API → БД.
 * Помечается DEMO — это не телеметрия, а слово водителя с датой.
 */
function QueueReportDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSaved: () => void;
}) {
  const [hours, setHours] = React.useState("");
  const [reporter, setReporter] = React.useState("");
  const [note, setNote] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);

  const closeAndReset = () => {
    setHours("");
    setReporter("");
    setNote("");
    onOpenChange(false);
  };

  const submit = async () => {
    const h = Number(hours.replace(",", "."));
    if (!Number.isFinite(h) || h < 0 || h > 240 || !reporter.trim()) {
      toast({
        title: c.weather.reportDialog.errTitle,
        description: c.weather.reportDialog.errDesc,
        variant: "destructive",
      });
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          postId: "konysbayeva",
          hours: Math.round(h),
          reporter: reporter.trim().slice(0, 60),
          note: note.trim().slice(0, 200),
        }),
      });
      if (!res.ok) throw new Error("bad status");
      toast({
        title: c.weather.reportDialog.okTitle,
        description: c.weather.reportDialog.okDesc,
      });
      closeAndReset();
      onSaved();
    } catch {
      toast({
        title: c.weather.reportDialog.netErrTitle,
        description: c.weather.reportDialog.netErrDesc,
      });
    } finally {
      setSending(false);
    }
  };

  const d = c.weather.reportDialog;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-line rounded-jolda max-w-md">
        <DialogHeader>
          <DialogTitle className="font-bold">{d.title}</DialogTitle>
          <DialogDescription className="text-[13px]">{d.hint}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 py-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="qr-hours" className="text-[13px]">{d.hoursLabel}</Label>
              <Input
                id="qr-hours"
                inputMode="numeric"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
                placeholder={d.hoursPlaceholder}
                className="bg-background border-input"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="qr-name" className="text-[13px]">{d.nameLabel}</Label>
              <Input
                id="qr-name"
                value={reporter}
                onChange={(e) => setReporter(e.target.value)}
                placeholder={d.namePlaceholder}
                className="bg-background border-input"
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="qr-note" className="text-[13px]">{d.noteLabel}</Label>
            <Textarea
              id="qr-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={d.notePlaceholder}
              className="bg-background border-input min-h-16"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={closeAndReset} className="border-line">
            {c.common.cancel}
          </Button>
          <Button onClick={submit} disabled={sending} className="bg-primary text-primary-foreground">
            {sending ? c.common.loading : d.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const WEATHER_AS_OF = ASSUMPTIONS.asOfLabel;
export const fmtKzt = formatKzt;

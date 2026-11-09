"use client";
/**
 * Попутчики: доска LCL-консолидации — «карпул для контейнеров».
 *
 * Демо-момент: худи из Иу соло на ж/д НЕ ПРОДАЁТСЯ (минимум 500 кг оплачиваемого
 * веса платит один), а в пуле JOLDA-POOL-7KQ — ПРОДАЁТСЯ: фрахт и последняя миля
 * делятся по м³-долям, движок пересчитывает ТС, пошлину и НДС от доли фрахта.
 *
 * Приватность по конструкции: доска знает про участников только м³, кг, класс
 * груза и окно готовности. Цены, потолок и контакты не показываются и не
 * отправляются — полезная нагрузка вступления это четыре поля и метка.
 * Оффлайн: если /api/pools недоступен, доска строится из сида напрямую,
 * режим только чтение.
 */
import * as React from "react";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import poolsFallback from "@/data/pools.json";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import {
  VERDICT_RANK,
  fxFromAssumptions,
  formatKzt,
  getCatalogRow,
  matchPool,
  poolCompatible,
  poolPublicView,
  pooledFreightShares,
  quoteFor,
  soloVsPooled,
} from "@/engine";
import type { CargoClass, PoolPublicView, PoolSpec, Shipment } from "@/engine";
import { Kzt, VerdictBadge } from "./bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  Calendar,
  Check,
  Copy,
  LogIn,
  LogOut,
  Package,
  Train,
  Truck,
  Users,
  X,
} from "lucide-react";

/** Доска с сервера: публичное лицо пула + id её строки (null — она не в пуле). */
type BoardPool = PoolPublicView & { myMemberId: string | null };

/** Метка её строки: сервер подставляет её в GET (MY_MEMBER_LABEL в pools-server). */
const MY_MEMBER_LABEL = "Вы (Айгерим)";

/** Её метка в расчётах движка — как в задаче: soloVsPooled(shipment, spec, «Айгерим»). */
const ENGINE_MY_LABEL = "Айгерим";

/** Сид для оффлайн-доски (тот же JSON, что раскладывает сервер). */
interface SeedMember {
  label: string;
  cbm: number;
  kg: number;
  cargoClass: string;
  readyDateIso: string;
  optIn: boolean;
}
interface SeedPool {
  code: string;
  origin: string;
  cityRu: string;
  routeId: string;
  readyWindowDays: number;
  demo: boolean;
  members: SeedMember[];
}

function seedToSpec(p: SeedPool): PoolSpec {
  return {
    code: p.code,
    origin: p.origin === "UZ" ? "UZ" : "CN",
    cityRu: p.cityRu,
    readyWindowDays: p.readyWindowDays,
    routeId: p.routeId === "cn-truck" ? "cn-truck" : "cn-rail",
    demo: p.demo !== false,
    members: p.members.map((m) => ({
      label: m.label,
      cbm: m.cbm,
      kg: m.kg,
      cargoClass: m.cargoClass as CargoClass,
      readyDateIso: m.readyDateIso,
      optIn: m.optIn,
    })),
  };
}

/** Оффлайн-доска: движок считает то же лицо из сида — без сети и без записей. */
function offlineBoard(): BoardPool[] {
  const seed = poolsFallback as { capacityCbm?: number; pools: SeedPool[] };
  return seed.pools.map((p) => ({
    ...poolPublicView(seedToSpec(p), seed.capacityCbm ?? 68),
    myMemberId: null,
  }));
}

/**
 * Публичное лицо → чистый тип движка. Её строку исключаем: движок
 * (soloVsPooled / pooledFreightShares) добавляет её сам — иначе двойной счёт.
 */
function specFromView(v: BoardPool): PoolSpec {
  return {
    code: v.code,
    origin: v.origin,
    cityRu: v.cityRu,
    readyWindowDays: v.readyWindowDays,
    routeId: v.routeId,
    demo: v.demo,
    members: v.members
      .filter((m) => m.label !== MY_MEMBER_LABEL)
      .map((m) => ({
        label: m.label,
        cbm: m.cbm,
        kg: m.kg,
        cargoClass: m.cargoClass,
        readyDateIso: m.readyDateIso,
        optIn: m.optIn,
      })),
  };
}

/** Её м³: объём партии или оценка по объёмному весу (200 кг/м³). */
function myCbm(s: Shipment): number {
  return s.volumeM3 != null && s.volumeM3 > 0 ? s.volumeM3 : s.chargeableKg / 200;
}

/** Псевдо-партия демо-участника — как pseudoShipment движка: для долей нужны только кг и м³. */
function pseudoShipment(m: { cbm: number; kg: number }, base: Shipment): Shipment {
  return {
    ...base,
    pieces: Math.max(1, Math.round(m.kg)),
    chargeableKg: m.kg,
    volumeM3: m.cbm,
    description: `${m.cbm} м³, ${m.kg} кг`,
  };
}

/** Дефолтная готовность — сегодня + 3 дня по настоящим часам. */
function defaultReadyDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 3);
  return d.toISOString().slice(0, 10);
}

/** Копирование с фолбэком для контекстов без clipboard API. */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export function PoolView() {
  const locale = useJolda((s) => s.locale);
  const shipment = useJolda((s) => s.shipment);
  const c = getCopy(locale);

  const [board, setBoard] = React.useState<BoardPool[] | null>(null);
  const [offline, setOffline] = React.useState(false);
  const [readyDate, setReadyDate] = React.useState(defaultReadyDate);
  const [joinTarget, setJoinTarget] = React.useState<BoardPool | null>(null);
  const [busyCode, setBusyCode] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/pools", { cache: "no-store" });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data = await res.json();
      if (!data.ok || !Array.isArray(data.pools)) throw new Error("bad payload");
      setBoard(data.pools as BoardPool[]);
      setOffline(false);
    } catch {
      setBoard(offlineBoard());
      setOffline(true);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const myClass = getCatalogRow(shipment.catalogRowId).delayClass as CargoClass;

  /** Вступление: отправляются ТОЛЬКО м³, кг, класс, дата и демо-метка. */
  const confirmJoin = async (pool: BoardPool) => {
    setBusyCode(pool.code);
    try {
      const res = await fetch("/api/pools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: pool.code,
          cbm: Math.min(68, Math.max(0.1, Math.round(myCbm(shipment) * 100) / 100)),
          kg: Math.min(20_000, Math.max(1, Math.round(shipment.chargeableKg))),
          cargoClass: myClass,
          readyDateIso: readyDate,
          label: "Айгерим (демо)",
        }),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      await load();
      toast.success(c.poolView.joinedToast);
    } catch {
      toast.error(c.poolView.joinFail);
    } finally {
      setBusyCode(null);
      setJoinTarget(null);
    }
  };

  const leave = async (pool: BoardPool) => {
    if (!pool.myMemberId) return;
    setBusyCode(pool.code);
    try {
      const res = await fetch("/api/pools/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId: pool.myMemberId, action: "leave" }),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      await load();
      toast(c.poolView.leftToast);
    } catch {
      toast.error(c.poolView.leaveFail);
    } finally {
      setBusyCode(null);
    }
  };

  const copyCode = async (code: string) => {
    const ok = await copyToClipboard(code);
    if (ok) toast.success(c.poolView.codeCopied);
    else toast(code);
  };

  return (
    <div className="max-w-5xl mx-auto">
      {/* Шапка вкладки */}
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight flex flex-wrap items-center gap-2.5">
            {c.poolView.title}
            <span className="stamp !text-[10px]">{c.poolView.demo}</span>
          </h1>
          <p className="text-sm text-ink-soft mt-2 leading-relaxed">{c.poolView.lead}</p>
          <p className="mt-2 text-xs leading-relaxed text-ink-soft border-l-2 border-saffron pl-2.5">
            {c.poolView.railHint}
          </p>
          {shipment.origin === "UZ" && (
            <p className="mt-2 text-xs leading-relaxed text-ink-soft border-l-2 border-saffron pl-2.5">
              {c.poolView.uzNote}
            </p>
          )}
        </div>

        {/* Дата готовности партии — двигает совместимость окон */}
        <div className="shrink-0">
          <label htmlFor="pool-ready-date" className="text-[11px] uppercase tracking-wide text-ink-soft font-semibold flex items-center gap-1.5">
            <Calendar className="size-3.5" />
            {c.poolView.readyDate}
          </label>
          <Input
            id="pool-ready-date"
            type="date"
            value={readyDate}
            onChange={(e) => setReadyDate(e.target.value)}
            className="mt-1.5 w-44 tnum bg-card"
          />
        </div>
      </header>

      {/* Доска */}
      {board == null ? (
        <div className="mt-5 grid gap-3" aria-busy="true" aria-label={c.poolView.title}>
          {[0, 1, 2].map((i) => (
            <div key={i} className="bg-card border border-line rounded-jolda p-4 h-44 animate-pulse" />
          ))}
        </div>
      ) : (
        <section aria-label={c.poolView.title} className="mt-5 grid gap-3">
          {offline && (
            <p className="text-[11px] text-ink-soft">
              {c.poolView.offlineNote}
            </p>
          )}
          {board.map((pool) => (
            <PoolCard
              key={pool.code}
              pool={pool}
              shipment={shipment}
              readyDate={readyDate}
              offline={offline}
              busy={busyCode === pool.code}
              onJoinRequest={setJoinTarget}
              onLeave={leave}
              onCopyCode={copyCode}
            />
          ))}
        </section>
      )}

      {/* Согласие перед вступлением: что пул увидит, а что — никогда */}
      <Dialog open={joinTarget != null} onOpenChange={(o) => !o && setJoinTarget(null)}>
        <DialogContent className="bg-card border-line rounded-jolda max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold flex flex-wrap items-center gap-2">
              <Users className="size-4" />
              {c.poolView.consentTitle} — {joinTarget?.code ?? ""}
            </DialogTitle>
            <DialogDescription className="text-[11px] leading-relaxed text-left">
              {c.poolView.consentDeclarant}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2.5">
            <div className="border border-good/50 bg-good-soft/40 rounded-jolda p-3">
              <p className="text-xs font-semibold text-good flex items-center gap-1.5">
                <Check className="size-3.5" /> {c.poolView.consentSees}
              </p>
              <p className="text-xs mt-0.5">{c.poolView.consentSeesList}:</p>
              <ul className="mt-1.5 text-xs tnum space-y-0.5">
                <li>м³: {myCbm(shipment).toLocaleString("ru-RU")}</li>
                <li>{c.poolView.kg}: {Math.round(shipment.chargeableKg).toLocaleString("ru-RU")}</li>
                <li>{c.poolView.classes[myClass]}</li>
                <li className="flex items-center gap-1">
                  <Calendar className="size-3" /> {readyDate}
                </li>
              </ul>
            </div>
            <div className="border border-risk/40 bg-risk-soft/40 rounded-jolda p-3">
              <p className="text-xs font-semibold text-risk flex items-center gap-1.5">
                <X className="size-3.5" /> {c.poolView.consentNeverSees}
              </p>
              <p className="text-xs mt-0.5">{c.poolView.consentNeverList}</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setJoinTarget(null)}>
              {c.common.cancel}
            </Button>
            <Button
              size="sm"
              onClick={() => joinTarget && confirmJoin(joinTarget)}
              disabled={busyCode != null}
            >
              <LogIn className="size-3.5" />
              {c.poolView.consentConfirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Toaster position="bottom-right" />
    </div>
  );
}

function PoolCard({
  pool,
  shipment,
  readyDate,
  offline,
  busy,
  onJoinRequest,
  onLeave,
  onCopyCode,
}: {
  pool: BoardPool;
  shipment: Shipment;
  readyDate: string;
  offline: boolean;
  busy: boolean;
  onJoinRequest: (pool: BoardPool) => void;
  onLeave: (pool: BoardPool) => void;
  onCopyCode: (code: string) => void;
}) {
  const locale = useJolda((s) => s.locale);
  const setView = useJolda((s) => s.setView);
  const c = getCopy(locale);

  const spec = React.useMemo(() => specFromView(pool), [pool]);
  const match = React.useMemo(
    () => matchPool(shipment, spec, readyDate),
    [shipment, spec, readyDate],
  );
  const isRail = pool.routeId === "cn-rail";
  const isMember = pool.myMemberId != null;

  // Соло против пула — только для совместимого ж/д: там живёт демо-переворот.
  const sv = React.useMemo(
    () => (match.compatible && isRail ? soloVsPooled(shipment, spec, ENGINE_MY_LABEL) : null),
    [match.compatible, isRail, shipment, spec],
  );
  const fx = React.useMemo(() => fxFromAssumptions(), []);
  const soloQuote = React.useMemo(
    () => (sv ? quoteFor(shipment, "cn-rail", fx) : null),
    [sv, shipment, fx],
  );
  // Пуленная партия — тот же прогон движка, что внутри soloVsPooled:
  // её доли вместо тарифных строк, ТС/пошлина/НДС пересчитаны от доли фрахта.
  const pooledQuote = React.useMemo(
    () =>
      sv
        ? quoteFor(
            { ...shipment, lastMileOverrideUsd: sv.lastMileShareKzt / fx.usdKzt },
            "cn-rail",
            fx,
            { freightOverrideUsd: sv.freightShareKzt / fx.usdKzt },
          )
        : null,
    [sv, shipment, fx],
  );
  const pooledSuggested =
    sv != null ? Math.round(sv.pooledShelfKzt * (1 + shipment.targetMarginPct / 100)) : 0;
  const flip =
    soloQuote != null &&
    pooledQuote != null &&
    VERDICT_RANK[pooledQuote.verdict] > VERDICT_RANK[soloQuote.verdict];

  // Доли пула: демо-участники (совместимые с её классом) + она — как в движке.
  const shares = React.useMemo(() => {
    if (!sv) return null;
    const myCls = getCatalogRow(shipment.catalogRowId).delayClass as CargoClass;
    const members = [
      ...spec.members
        .filter((m) => poolCompatible(m.cargoClass, myCls))
        .map((m) => ({
          label: m.label,
          cbm: m.cbm,
          kg: m.kg,
          shipment: pseudoShipment(m, shipment),
        })),
      { label: MY_MEMBER_LABEL, cbm: myCbm(shipment), kg: shipment.chargeableKg, shipment },
    ];
    return pooledFreightShares(members, pool.routeId);
  }, [sv, spec, shipment, pool.routeId]);

  const catalogRow = getCatalogRow(shipment.catalogRowId);
  const perUnit = catalogRow.unitKind === "kg" ? c.routes.perKg : c.routes.perPiece;
  const unitWord = perUnit.replace("₸/", "");
  const fillPct = Math.min(100, (pool.totalCbm / pool.capacityCbm) * 100);

  return (
    <article
      className={cn(
        "bg-card border rounded-jolda p-4 rise-in",
        match.compatible ? "border-line" : "border-line/70",
      )}
      aria-label={`${pool.code} — ${pool.cityRu}`}
    >
      {/* Шапка пула: код, город, режим, окно + вердикт матча */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex flex-wrap items-center gap-2">
          <span className="stamp !text-[10px]">{pool.code}</span>
          <span className="text-sm font-bold">{pool.cityRu}</span>
          <span className="flex items-center gap-1 text-[11px] text-ink-soft">
            {isRail ? <Train className="size-3.5" /> : <Truck className="size-3.5" />}
            {isRail ? c.poolView.modeRail : c.poolView.modeTruck}
          </span>
          <span className="flex items-center gap-1 text-[11px] text-ink-soft tnum">
            <Calendar className="size-3" />±{pool.readyWindowDays} {c.poolView.daysShort}
          </span>
        </div>
        {match.compatible ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-good border border-good bg-good-soft rounded-md px-2 py-1">
            <Check className="size-3.5" />
            {c.poolView.matchOk}
          </span>
        ) : (
          <span className="inline-flex items-start gap-1.5 text-[11px] text-ink-soft border border-line bg-paper-deep/50 rounded-md px-2 py-1 max-w-[18rem]">
            <X className="size-3.5 shrink-0 mt-px text-risk" />
            <span>
              {c.poolView.matchNo}: {match.reasonRu}
            </span>
          </span>
        )}
      </div>

      {/* Заполнение контейнера */}
      <div className="mt-3">
        <div className="flex items-baseline justify-between text-[11px] mb-1">
          <span className="text-ink-soft uppercase tracking-wide">{c.poolView.fill}</span>
          <span className="tnum font-semibold">
            {pool.totalCbm.toLocaleString("ru-RU")} {c.poolView.of} {pool.capacityCbm}{" "}
            {c.poolView.cbm}
          </span>
        </div>
        <Progress
          value={fillPct}
          className="h-2 bg-paper-deep [&_[data-slot=progress-indicator]]:bg-saffron"
          aria-label={`${c.poolView.fill}: ${pool.totalCbm} / ${pool.capacityCbm} ${c.poolView.cbm}`}
        />
      </div>

      {/* Участники: анонимные метки, только м³/кг/класс/окно */}
      <ul
        className="mt-3 space-y-1.5 max-h-64 overflow-y-auto jolda-scroll pr-1"
        aria-label={c.poolView.members}
      >
        {pool.members.map((m, i) => {
          const mine = m.label === MY_MEMBER_LABEL;
          return (
            <li
              key={`${m.label}-${i}`}
              className={cn(
                "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs border rounded-md px-2.5 py-1.5",
                mine ? "border-saffron bg-saffron-soft/40" : "border-line bg-paper/60",
              )}
            >
              <span className={cn("font-semibold min-w-0 truncate", mine && "text-ink")}>
                {m.label}
              </span>
              {m.optIn ? (
                <span className="inline-flex items-center gap-1 text-good">
                  <Check className="size-3.5" />
                  {c.poolView.optInYes}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-ink-soft">
                  <X className="size-3.5" />
                  {c.poolView.optInWait}
                </span>
              )}
              <span className="tnum text-ink-soft ml-auto flex items-center gap-1">
                <Package className="size-3" />
                {m.cbm.toLocaleString("ru-RU")} {c.poolView.cbm} · {m.kg.toLocaleString("ru-RU")}{" "}
                {c.poolView.kg}
              </span>
              <span className="tnum text-ink-soft flex items-center gap-1">
                <Calendar className="size-3" />
                {m.readyDateIso}
              </span>
              <span className="text-ink-soft">{c.poolView.classes[m.cargoClass]}</span>
            </li>
          );
        })}
      </ul>

      {/* Почему матч такой */}
      <p className="mt-2.5 text-xs flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-ink-soft">{c.poolView.matchTitle}:</span>
        <span className={match.compatible ? "font-semibold text-good" : "font-semibold text-risk"}>
          {match.compatible ? c.poolView.matchOk : c.poolView.matchNo}
        </span>
        <span className="text-ink-soft">— {match.reasonRu}</span>
      </p>

      {/* Соло против пула — демо-переворот */}
      {sv && soloQuote && pooledQuote && (
        <div className="mt-3 border border-line rounded-jolda p-3 bg-paper/60">
          <p className="text-[11px] uppercase tracking-wide font-semibold text-ink-soft">
            {c.poolView.soloVsPool}
          </p>

          <div className="mt-2 grid grid-cols-2 gap-3">
            <div>
              <p className="text-[11px] text-ink-soft">
                {c.poolView.solo} · {c.poolView.modeRail}
              </p>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <span className="shelf-price text-[clamp(1.7rem,6.5vw,2.6rem)] tnum">
                  {sv.soloShelfKzt.toLocaleString("ru-RU")}
                </span>
                <span className="text-[11px] font-semibold text-ink-soft">{perUnit}</span>
              </div>
              <VerdictBadge
                verdict={soloQuote.verdict}
                label={c.verdicts[soloQuote.verdict]}
                className="mt-1"
              />
            </div>
            <div>
              <p className="text-[11px] text-ink-soft">
                {c.poolView.pooled} · {sv.memberCount} {c.poolView.members}
              </p>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <span className="shelf-price text-[clamp(1.7rem,6.5vw,2.6rem)] tnum">
                  {sv.pooledShelfKzt.toLocaleString("ru-RU")}
                </span>
                <span className="text-[11px] font-semibold text-ink-soft">{perUnit}</span>
              </div>
              <VerdictBadge
                verdict={pooledQuote.verdict}
                label={c.verdicts[pooledQuote.verdict]}
                className="mt-1"
              />
            </div>
          </div>

          {/* Дельта полки */}
          <p className="mt-2 text-xs">
            {sv.deltaKzt < 0 ? (
              <span className="font-semibold text-good">
                {c.poolView.savings}:{" "}
                <Kzt value={Math.abs(sv.deltaKzt)} />/{unitWord}
              </span>
            ) : (
              <span className="text-ink-soft tnum">{formatKzt(sv.deltaKzt)}</span>
            )}
          </p>

          {/* ПЕРЕВОРОТ: соло не продаётся → в пуле продаётся */}
          {flip && (
            <div
              className="mt-2.5 bg-good-soft border border-good rounded-jolda px-3 py-2.5 text-center rise-in"
              role="status"
            >
              <p className="text-[13px] font-bold uppercase tracking-wide flex flex-wrap items-center justify-center gap-x-2 gap-y-1.5">
                <span className="text-ink-soft">{c.poolView.solo}:</span>
                <VerdictBadge
                  verdict={soloQuote.verdict}
                  label={c.verdicts[soloQuote.verdict]}
                />
                <span aria-hidden="true" className="text-base">
                  →
                </span>
                <span className="text-ink-soft">{c.poolView.pooled}:</span>
                <VerdictBadge
                  verdict={pooledQuote.verdict}
                  label={c.verdicts[pooledQuote.verdict]}
                />
              </p>
            </div>
          )}

          {/* Цена с маржой против потолка базара */}
          <p className="mt-2 text-xs tnum flex flex-wrap items-baseline gap-x-1.5">
            <span className="text-ink-soft">{c.routes.suggested}:</span>
            <span className="font-semibold">{formatKzt(pooledSuggested)}</span>
            {shipment.bazaarCeiling != null && (
              <>
                <span className="text-ink-soft">≤ {c.poolView.ceiling}</span>
                <span className="font-semibold">{formatKzt(shipment.bazaarCeiling)}</span>
              </>
            )}
          </p>

          <p className="mt-2 text-xs leading-relaxed text-ink-soft border-l-2 border-saffron pl-2.5">
            {sv.sentenceRu}
          </p>

          <Button
            variant="ghost"
            size="sm"
            className="mt-1.5 h-7 px-2 text-[11px] text-ink-soft hover:text-ink"
            onClick={() => setView("desk")}
          >
            {c.poolView.toDesk}
          </Button>
        </div>
      )}

      {/* Доли пула: метод наибольших остатков, сумма = счёт контейнера */}
      {shares && (
        <div className="mt-3">
          <p className="text-[11px] uppercase tracking-wide font-semibold text-ink-soft flex items-center gap-1.5">
            <Users className="size-3.5" />
            {c.poolView.allocationTitle}
          </p>
          <div className="mt-2 overflow-x-auto jolda-scroll">
            <table className="w-full text-xs tnum border-collapse min-w-[28rem]">
              <thead>
                <tr className="text-left text-ink-soft border-b border-line">
                  <th scope="col" className="py-1.5 pr-3 font-medium">
                    {c.poolView.memberCol}
                  </th>
                  <th scope="col" className="py-1.5 pr-3 font-medium text-right">
                    {c.poolView.cbm}
                  </th>
                  <th scope="col" className="py-1.5 pr-3 font-medium text-right">
                    {c.poolView.freightShare}, ₸
                  </th>
                  <th scope="col" className="py-1.5 font-medium text-right">
                    {c.poolView.lastMileShare}, ₸
                  </th>
                </tr>
              </thead>
              <tbody>
                {shares.members.map((m, i) => {
                  const mine = m.label === MY_MEMBER_LABEL;
                  return (
                    <tr
                      key={`${m.label}-${i}`}
                      className={cn("border-b border-line", mine && "bg-saffron-soft/40 font-semibold")}
                    >
                      <td className="py-1.5 pr-3">{m.label}</td>
                      <td className="py-1.5 pr-3 text-right">
                        {m.cbm.toLocaleString("ru-RU")}
                      </td>
                      <td className="py-1.5 pr-3 text-right">
                        {m.freightShareKzt.toLocaleString("ru-RU")}
                      </td>
                      <td className="py-1.5 text-right">
                        {m.lastMileShareKzt.toLocaleString("ru-RU")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="font-semibold border-t-2 border-ink">
                  <td className="py-1.5 pr-3">{c.poolView.totalCol}</td>
                  <td className="py-1.5 pr-3 text-right">
                    {shares.members
                      .reduce((s, m) => s + m.cbm, 0)
                      .toLocaleString("ru-RU")}
                  </td>
                  <td className="py-1.5 pr-3 text-right">
                    {shares.freightTotalKzt.toLocaleString("ru-RU")}
                  </td>
                  <td className="py-1.5 text-right">
                    {shares.lastMileTotalKzt.toLocaleString("ru-RU")}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-1.5 text-[11px] text-ink-soft flex items-center gap-1.5">
            <Check className="size-3 text-good" />
            {c.poolView.sumExact}
          </p>
        </div>
      )}

      {/* Действия: вступить (с согласием) / выйти + код для экспедитора */}
      {!offline && (
        <div className="mt-3 pt-3 border-t border-line flex flex-wrap items-center gap-2">
          {isMember ? (
            <>
              <span className="text-xs flex items-center gap-1.5 font-semibold">
                <Check className="size-3.5 text-good" />
                {c.poolView.joined}
              </span>
              <span className="text-xs text-ink-soft">{c.poolView.code}:</span>
              <button
                type="button"
                onClick={() => onCopyCode(pool.code)}
                className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wide border border-line rounded-md px-2 py-1 hover:bg-accent transition-colors"
                aria-label={`${c.common.copy}: ${pool.code}`}
              >
                {pool.code}
                <Copy className="size-3" />
              </button>
              <Button
                variant="outline"
                size="sm"
                className="ml-auto h-7 text-[11px] border-line bg-transparent hover:bg-accent text-risk"
                onClick={() => onLeave(pool)}
                disabled={busy}
              >
                <LogOut className="size-3" />
                {c.poolView.leave}
              </Button>
            </>
          ) : match.compatible ? (
            <Button
              size="sm"
              className="ml-auto h-7 text-[11px]"
              onClick={() => onJoinRequest(pool)}
              disabled={busy}
            >
              <LogIn className="size-3.5" />
              {c.poolView.join}
            </Button>
          ) : null}
        </div>
      )}
    </article>
  );
}

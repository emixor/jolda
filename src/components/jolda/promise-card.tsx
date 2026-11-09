"use client";
/**
 * Обещание: карточка, которую не стыдно переслать в WhatsApp.
 * Два лица: клиенту (цена, сроки, что включено) и себе (полка, маржа,
 * отпечаток). Замораживается на 48 часов. Копирование обязано работать.
 *
 * Неизменяемость всерьёз: текст строится из ЗАМОРОЖЕННОЙ записи (record),
 * а не из живого расчёта — смена истории не переписывает выданное обещение.
 * Смена цены — это новая версия: v2 с parentPublicId и новым отпечатком.
 */
import * as React from "react";
import {
  buildPromise,
  promiseClientText,
  promiseOwnerText,
  formatValidUntil,
} from "@/engine";
import type { LandedResult, PromiseRecord } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { SectionTitle, Kzt } from "./bits";
import { FxGuardBlock } from "./fx-guard-block";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { Check, Copy, Eye, EyeOff, Link2, MessageCircle, Printer, Snowflake } from "lucide-react";

export function PromiseCard({
  shipment,
  landed,
}: {
  shipment: Parameters<typeof buildPromise>[0]["shipment"];
  landed: LandedResult;
}) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const freezePromise = useJolda((s) => s.freezePromise);
  const [record, setRecord] = React.useState<PromiseRecord | null>(null);
  const [face, setFace] = React.useState<"client" | "owner">("client");
  const [clientPrice, setClientPrice] = React.useState<number | null>(null);
  const [savingV2, setSavingV2] = React.useState(false);

  const canCreate = landed.winnerRouteId != null;
  const priceDirty =
    record != null && clientPrice != null && clientPrice !== record.clientPrice;

  const saveToServer = React.useCallback(async (p: PromiseRecord) => {
    try {
      const res = await fetch("/api/promises", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p),
      });
      if (!res.ok) throw new Error();
    } catch {
      toast({ title: c.promise.saveFail });
    }
  }, [c.promise.saveFail]);

  const freeze = async () => {
    if (!landed.winnerRouteId) return;
    const p = buildPromise({
      shipment,
      landed,
      routeId: landed.winnerRouteId,
      clientPrice: clientPrice ?? undefined,
    });
    setRecord(p);
    setClientPrice(p.clientPrice);
    freezePromise(p);
    toast({ title: c.promise.frozen, description: `${c.promise.validUntil} — до ${formatValidUntil(p.validUntilIso)}` });
    // Тихо сохраняем на сервер; локальная копия уже живёт в браузере.
    void saveToServer(p);
  };

  /** Новая версия: новое тело обещания, v+1, parentPublicId, свежий срок. */
  const freezeVersion = async () => {
    if (!record || !landed.winnerRouteId || clientPrice == null) return;
    setSavingV2(true);
    try {
      const v2 = buildPromise({
        shipment,
        landed,
        routeId: landed.winnerRouteId,
        clientPrice,
        version: record.version + 1,
        parentPublicId: record.publicId,
      });
      setRecord(v2);
      freezePromise(v2);
      toast({ title: c.promise.versionFrozen, description: `${v2.publicId} · v${v2.version} ← ${record.publicId}` });
      void saveToServer(v2);
    } finally {
      setSavingV2(false);
    }
  };

  /** Текст — из замороженной записи; цена — из поля, если её правят. */
  const effectiveRecord: PromiseRecord | null = record
    ? { ...record, clientPrice: clientPrice ?? record.clientPrice }
    : null;

  const copyText = async () => {
    if (!effectiveRecord) return;
    const text =
      face === "client"
        ? promiseClientText(effectiveRecord, effectiveRecord.catalogRow.nameRu)
        : promiseOwnerText(effectiveRecord, effectiveRecord.catalogRow.nameRu);
    try {
      await navigator.clipboard.writeText(text);
      toast({
        title: c.promise.copied,
        description: priceDirty ? c.promise.priceChanged : undefined,
      });
    } catch {
      // Фолбэк для старых браузеров
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      toast({ title: c.promise.copied, description: priceDirty ? c.promise.priceChanged : undefined });
    }
  };

  const shareLink = async () => {
    if (!record) return;
    const url = `${window.location.origin}/?promise=${record.publicId}`;
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: c.promise.share, description: url });
    } catch {
      toast({ title: url });
    }
  };

  /** WhatsApp — клиентское лицо (без маржи и себестоимости) + ссылка. */
  const shareWhatsApp = () => {
    if (!effectiveRecord) return;
    const text = promiseClientText(effectiveRecord, effectiveRecord.catalogRow.nameRu);
    const url = `${window.location.origin}/?promise=${effectiveRecord.publicId}`;
    window.open(
      `https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`,
      "_blank",
      "noopener,noreferrer",
    );
  };

  const marginPct =
    effectiveRecord && clientPrice != null && clientPrice > 0
      ? ((clientPrice - effectiveRecord.shelfCostPerUnit) / clientPrice) * 100
      : null;

  return (
    <section aria-label={c.promise.title} className="mb-4">
      <SectionTitle>{c.promise.title}</SectionTitle>

      {!record ? (
        <div className="bg-card border border-line rounded-jolda p-4">
          <p className="text-xs text-ink-soft leading-relaxed mb-3">
            Заморозим FX, тариф, код, маршрут, очередь и цену на 48 часов. В обещание уходит
            окно P10–P90 — то же, что в карточке маршрута. Потом любой счёт можно разобрать
            в «Вскрытии» — расхождение станет разговором с экспедитором, а не ощущением.
          </p>
          <Button
            onClick={freeze}
            disabled={!canCreate}
            className="w-full h-11 bg-ink text-paper hover:bg-ink/90 text-sm font-semibold"
          >
            <Snowflake className="size-4" /> {c.promise.create}
          </Button>
        </div>
      ) : (
        <div className="bg-card border border-ink rounded-jolda shadow-[4px_4px_0_0_var(--ink)] p-4 rise-in">
          {/* Переключатель лица */}
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex border border-line rounded-md overflow-hidden h-8">
              <button
                type="button"
                onClick={() => setFace("client")}
                className={cn(
                  "px-3 text-xs font-semibold flex items-center gap-1.5",
                  face === "client" ? "bg-ink text-paper" : "hover:bg-accent",
                )}
                aria-pressed={face === "client"}
              >
                <Eye className="size-3.5" /> {c.promise.clientFace}
              </button>
              <button
                type="button"
                onClick={() => setFace("owner")}
                className={cn(
                  "px-3 text-xs font-semibold flex items-center gap-1.5",
                  face === "owner" ? "bg-ink text-paper" : "hover:bg-accent",
                )}
                aria-pressed={face === "owner"}
              >
                <EyeOff className="size-3.5" /> {c.promise.ownerFace}
              </button>
            </div>
            <span className="stamp">{record.publicId}</span>
          </div>

          {/* Клиентское лицо — из замороженной записи, не из живого расчёта */}
          {face === "client" ? (
            <div className="space-y-2.5">
              <p className="text-sm leading-snug whitespace-pre-line">
                {promiseClientText(effectiveRecord!, effectiveRecord!.catalogRow.nameRu)}
              </p>
              <p className="text-[11px] text-ink-soft">
                {c.promise.assumptions}: код {record.catalogRow.tnved} · тариф {record.tariffVersion} ·{" "}
                {record.weatherAsOf}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <p className="text-sm leading-snug whitespace-pre-line tnum">
                {promiseOwnerText(effectiveRecord!, effectiveRecord!.catalogRow.nameRu)}
              </p>
              <div className="grid gap-1.5">
                <Label htmlFor="client-price" className="text-[11px] text-ink-soft">
                  {c.promise.clientPrice}
                </Label>
                <Input
                  id="client-price"
                  inputMode="numeric"
                  value={clientPrice ?? record.clientPrice}
                  onChange={(e) => {
                    const v = Number(e.target.value.replace(/\D/g, ""));
                    setClientPrice(Number.isFinite(v) ? v : 0);
                  }}
                  className="bg-background border-input h-9 tnum w-40"
                />
                {marginPct != null && (
                  <p className="text-xs">
                    {c.promise.marginLabel}:{" "}
                    <span className={cn("font-semibold tnum", marginPct > 15 ? "text-good" : "text-saffron")}>
                      {marginPct.toFixed(1).replace(".", ",")}%
                    </span>{" "}
                    · {c.promise.costLabel}: <Kzt value={record.shelfCostPerUnit} />
                  </p>
                )}
                {priceDirty && (
                  <p className="text-[11px] text-risk leading-snug border-l-2 border-risk pl-2">
                    {c.promise.priceChanged}
                  </p>
                )}
                <FxGuardBlock record={record} />
              </div>
            </div>
          )}

          {/* Действия */}
          <div className="flex flex-wrap gap-2 mt-4 pt-3 border-t border-line">
            <Button onClick={copyText} className="h-9 bg-ink text-paper hover:bg-ink/90 text-xs font-semibold">
              {face === "client" ? <Copy className="size-3.5" /> : <Check className="size-3.5" />}
              {face === "client" ? c.promise.copy : c.common.copy}
            </Button>
            <Button
              variant="outline"
              onClick={shareLink}
              className="h-9 border-line bg-transparent hover:bg-accent text-xs"
            >
              <Link2 className="size-3.5" /> {c.promise.share}
            </Button>
            <Button
              variant="outline"
              onClick={shareWhatsApp}
              className="h-9 border-line bg-transparent hover:bg-accent text-xs"
            >
              <MessageCircle className="size-3.5" /> {c.promise.whatsapp}
            </Button>
            <Button
              variant="outline"
              onClick={() => window.print()}
              title={c.promise.printNote}
              className="h-9 border-line bg-transparent hover:bg-accent text-xs"
            >
              <Printer className="size-3.5" /> {c.promise.print}
            </Button>
            {priceDirty ? (
              <Button
                onClick={freezeVersion}
                disabled={savingV2}
                className="h-9 bg-saffron text-ink hover:bg-saffron/90 text-xs font-semibold"
              >
                <Snowflake className="size-3.5" /> {c.promise.freezeVersion} · v{record.version + 1}
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() => {
                  setRecord(null);
                  setClientPrice(null);
                }}
                className="h-9 border-line bg-transparent hover:bg-accent text-xs"
              >
                {c.promise.newVersion}
              </Button>
            )}
          </div>
          <p className="mt-2 text-[11px] text-ink-soft tnum">
            {c.promise.fingerprint}: {record.fingerprint} · до {formatValidUntil(record.validUntilIso)}
            {record.parentPublicId ? ` · v${record.version} ← ${record.parentPublicId}` : ""}
          </p>
        </div>
      )}
    </section>
  );
}

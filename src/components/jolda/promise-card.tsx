"use client";
/**
 * Обещание: карточка, которую не стыдно переслать в WhatsApp.
 * Два лица: клиенту (цена, сроки, что включено) и себе (полка, маржа,
 * отпечаток). Замораживается на 48 часов. Копирование обязано работать.
 */
import * as React from "react";
import {
  buildPromise,
  promiseClientText,
  promiseOwnerText,
  formatArrival,
  formatValidUntil,
} from "@/engine";
import type { LandedResult, PromiseRecord } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { SectionTitle, Kzt } from "./bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { Check, Copy, Eye, EyeOff, Link2, Snowflake } from "lucide-react";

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

  const canCreate = landed.winnerRouteId != null;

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
  };

  const copyText = async () => {
    if (!record) return;
    const text =
      face === "client"
        ? promiseClientText(record, landed.catalogRow.nameRu)
        : promiseOwnerText(record, landed.catalogRow.nameRu);
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: c.promise.copied });
    } catch {
      // Фолбэк для старых браузеров
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      toast({ title: c.promise.copied });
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

  const marginPct =
    record && clientPrice != null && clientPrice > 0
      ? ((clientPrice - record.shelfCostPerUnit) / clientPrice) * 100
      : null;

  return (
    <section aria-label={c.promise.title} className="mb-4">
      <SectionTitle>{c.promise.title}</SectionTitle>

      {!record ? (
        <div className="bg-card border border-line rounded-jolda p-4">
          <p className="text-xs text-ink-soft leading-relaxed mb-3">
            Заморозим FX, тариф, код, маршрут, очередь и цену на 48 часов. Потом любой счёт
            можно разобрать в «Вскрытии» — расхождение станет разговором с экспедитором, а не ощущением.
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

          {/* Клиентское лицо */}
          {face === "client" ? (
            <div className="space-y-2.5">
              <p className="text-sm leading-snug whitespace-pre-line">
                {promiseClientText(record, landed.catalogRow.nameRu)}
              </p>
              <p className="text-[11px] text-ink-soft">
                {c.promise.assumptions}: код {record.catalogRow.tnved} · тариф {record.tariffVersion} ·
                курс-допущение USD {record.fx.usdKzt} · очередь до {record.queueAssumptionHours ?? 0} ч ·{" "}
                {record.weatherAsOf}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <p className="text-sm leading-snug whitespace-pre-line tnum">
                {promiseOwnerText(record, landed.catalogRow.nameRu)}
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
              onClick={() => setRecord(null)}
              className="h-9 border-line bg-transparent hover:bg-accent text-xs"
            >
              Новая версия
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-ink-soft tnum">
            {c.promise.fingerprint}: {record.fingerprint} · до {formatValidUntil(record.validUntilIso)}
          </p>
        </div>
      )}
    </section>
  );
}

export { formatArrival };

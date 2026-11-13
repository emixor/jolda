"use client";
/**
 * Карта водителя: чек-лист не умирает в приложении — уезжает в кабину.
 * Одно касание — WhatsApp: маршрут, пост, бумаги. Ни одной цены:
 * водителю — дорога, экономику видит только владелец.
 */
import * as React from "react";
import { computePreflight, driverHandoff } from "@/engine";
import type { Shipment } from "@/engine/types";
import type { RouteQuote } from "@/engine/types";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { SectionTitle } from "./bits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { Truck } from "lucide-react";

export function DriverCard({
  shipment,
  winner,
}: {
  shipment: Shipment;
  winner: RouteQuote;
}) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const [open, setOpen] = React.useState(false);

  const handoff = React.useMemo(
    () => driverHandoff(shipment, { routeId: winner.routeId, postId: winner.postId ?? null }, computePreflight(shipment)),
    [shipment, winner.routeId, winner.postId],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(handoff.textRu);
      toast({ title: c.driver.copied, description: c.driver.copiedHint });
    } catch {
      const ta = document.createElement("textarea");
      ta.value = handoff.textRu;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      toast({ title: c.driver.copied, description: c.driver.copiedHint });
    }
  };

  const toWhatsApp = () => {
    window.open(
      `https://wa.me/?text=${encodeURIComponent(handoff.textRu)}`,
      "_blank",
      "noopener,noreferrer",
    );
  };

  return (
    <section aria-label={c.driver.title} className="mb-6">
      <SectionTitle>{c.driver.title}</SectionTitle>
      <div className="bg-card border border-line rounded-jolda p-4 sm:p-5">
        <p className="text-[13px] text-ink-soft leading-relaxed mb-3.5">
          {c.driver.lead}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => setOpen(true)}
            className="h-11 bg-ink text-paper hover:bg-ink/90 text-[13px] font-semibold max-[380px]:h-auto max-[380px]:whitespace-normal max-[380px]:py-2 max-[380px]:leading-snug"
          >
            <Truck className="size-4 shrink-0" /> {c.driver.open} · {handoff.postName}
          </Button>
          <Button
            variant="outline"
            onClick={toWhatsApp}
            className="h-11 border-line bg-transparent hover:bg-accent text-[13px]"
          >
            {c.driver.whatsapp}
          </Button>
        </div>
        <p className="mt-2.5 text-[13px] text-ink-soft tnum">
          {c.driver.docs}: {handoff.docCount}
          {handoff.queueHours
            ? ` · ${c.driver.queue} ${handoff.queueHours[0]}–${handoff.queueHours[1]} ${c.driver.hours}`
            : ""}
        </p>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-card border-line rounded-jolda max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              <Truck className="size-4" /> {c.driver.dialogTitle}
            </DialogTitle>
            <DialogDescription className="text-[13px]">{c.driver.dialogHint}</DialogDescription>
          </DialogHeader>
          <pre className="text-[13px] leading-relaxed whitespace-pre-wrap font-sans max-h-72 overflow-y-auto jolda-scroll">
            {handoff.textRu}
          </pre>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} className="border-line">
              {c.common.close}
            </Button>
            <Button onClick={copy} className="bg-primary text-primary-foreground">
              {c.driver.copy}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

"use client";
/**
 * «Написать клиенту, что опаздывает» — спасательная фича для
 * скоропортящегося груза: приложение говорит предупредить покупателя
 * ДО того, как виноград умрёт, и готовит слова. Живёт рядом с карточкой
 * маршрута, когда verdict = СГОРИТ или груз — продовольствие.
 */
import * as React from "react";
import { ASSUMPTIONS } from "@/engine";
import type { LandedResult, RouteQuote, Shipment } from "@/engine/types";
import { getCopy } from "@/copy";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import { MessageCircleWarning, Sparkles } from "lucide-react";

function newDateLabel(extraDays: number): string {
  const base = new Date(`${ASSUMPTIONS.asOf}T10:00:00Z`);
  const d = new Date(base.getTime() + extraDays * 86400000);
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" });
}

export function DelayMessageButton({
  shipment,
  landed,
  quote,
}: {
  shipment: Shipment;
  landed: LandedResult;
  quote: RouteQuote;
}) {
  const c = getCopy("ru");
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const template = React.useMemo(() => {
    const extra = Math.ceil(quote.eta.p90Days - quote.eta.p50Days) + 2;
    return c.drafts.delayBody.replace("{date}", newDateLabel(quote.eta.highDays + extra));
  }, [quote, c]);

  React.useEffect(() => {
    if (open && !text) setText(template);
  }, [open, text, template]);

  const rewrite = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/ai/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "delay",
          goodsName: landed.catalogRow.nameRu,
          newDate: newDateLabel(quote.eta.highDays + 4),
          reason:
            quote.verdict === "BURN"
              ? "очередь на границе длиннее 48 часов, машина стоит"
              : "очередь на границе длиннее планируемой",
        }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (typeof data.text === "string" && data.text.length > 30) {
        setText(data.text);
        return;
      }
      throw new Error();
    } catch {
      setText(template); // шаблон уже честный
      toast({ title: "Модель недоступна — отправляйте шаблон, он честный" });
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: "Скопировано — вставляйте в WhatsApp" });
    } catch {
      /* clipboard недоступен — текст можно выделить руками */
    }
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="h-8 text-xs border-risk/60 text-risk hover:bg-risk-soft bg-transparent"
        onClick={() => setOpen(true)}
      >
        <MessageCircleWarning className="size-3.5" /> {c.drafts.delayTitle}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-card border-line rounded-jolda max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold">{c.drafts.delayTitle}</DialogTitle>
            <DialogDescription className="text-xs">
              Для скоропортящегося груза предупреждение покупателя — до того, как виноград
              умрёт. Приложение не обещает «всё будет» — оно готовит честные слова.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="bg-background border-input min-h-28 text-[13px] leading-relaxed"
            aria-label="Текст сообщения об опоздании"
          />
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={rewrite}
              disabled={busy}
              className="border-line bg-transparent hover:bg-accent"
            >
              <Sparkles className="size-3.5" /> Переписать моделью
            </Button>
            <Button onClick={copy} className="bg-ink text-paper hover:bg-ink/90">
              Скопировать
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

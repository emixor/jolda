"use client";
/**
 * «Спросите сначала»: ценность информации. Движок меряет размах полки по
 * каждому неизвестному полю; топ-3 становятся вопросами поставщику —
 * без единой цифры в тексте. Кнопка — в WhatsApp.
 */
import * as React from "react";
import { voiQuestions, voiWhatsAppText } from "@/engine/voi";
import type { LandedOverrides } from "@/engine/landed";
import type { Shipment } from "@/engine/types";
import { useJolda, whatIfOverrides } from "@/lib/store";
import { getCopy } from "@/copy";
import { formatKzt } from "@/engine/money";
import { SectionTitle } from "./bits";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";
import { MessageCircleQuestion, Copy, Check } from "lucide-react";

export function VoiPanel({ shipment }: { shipment: Shipment }) {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const whatIf = useJolda((s) => s.whatIf);
  const overrides: LandedOverrides | undefined = whatIfOverrides(whatIf);

  const voi = React.useMemo(() => voiQuestions(shipment, overrides), [shipment, whatIf]);
  const [copied, setCopied] = React.useState(false);

  if (!voi || voi.questions.length === 0) return null;

  const copyAll = async () => {
    const text = voiWhatsAppText(voi);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast({ title: c.common.copied });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: c.common.copy });
    }
  };

  const waHref = `https://wa.me/?text=${encodeURIComponent(voiWhatsAppText(voi))}`;

  return (
    <section aria-label={c.voi.title} className="mb-6">
      <div className="bg-card border border-line rounded-jolda p-4 sm:p-5">
        <SectionTitle className="!mb-1.5">
          <span className="flex items-center gap-2">
            <MessageCircleQuestion className="size-4.5" aria-hidden /> {c.voi.title}
          </span>
        </SectionTitle>
        <p className="text-[13px] text-ink-soft leading-relaxed mb-3.5">{c.voi.lead}</p>

        <ol className="space-y-3">
          {voi.questions.map((q, i) => (
            <li key={q.fieldKey} className="border-l-2 border-saffron pl-3.5">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <span className="stamp !text-[11px] !px-1.5 shrink-0">#{i + 1}</span>
                <p className="text-sm font-semibold">{q.titleRu}</p>
                <span className="text-xs text-risk tnum ml-auto whitespace-nowrap">
                  ±{formatKzt(Math.round(q.swingKzt / 2))}/{voi.routeId.includes("uz") ? c.common.units.kg : c.common.units.pieces}
                </span>
              </div>
              <p className="text-[13px] mt-1.5 leading-relaxed">{q.questionRu}</p>
              <p className="text-xs text-ink-soft mt-1 leading-snug">{q.whyRu}</p>
            </li>
          ))}
        </ol>

        <div className="mt-3.5 flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-9 border-line bg-transparent hover:bg-accent"
            onClick={copyAll}
          >
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            {c.voi.askAll}
          </Button>
          <a href={waHref} target="_blank" rel="noreferrer">
            <Button variant="outline" size="sm" className="h-9 border-line bg-transparent hover:bg-accent">
              {c.voi.whatsapp}
            </Button>
          </a>
        </div>
        <p className={cn("mt-2.5 text-xs text-ink-soft leading-snug")}>
          {c.voi.perBatch}: {voi.questions.map((q) => `${q.titleRu} — ${formatKzt(q.swingKzt)}`).join(" · ")}
        </p>
      </div>
    </section>
  );
}

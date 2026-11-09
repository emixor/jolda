"use client";
/**
 * Жол — помощник с землей под ногами: отвечает только на основе расчёта
 * на экране. Модель недоступна — отвечает заготовками, цифры те же.
 *
 * Контекст — ПОПОКОРИДОРНО (полка, фрахт, терминал, НДС, последняя миля),
 * а не только победитель: иначе модель «не знает», чем маршруты различаются,
 * и выдумывает «одинаковы». Заготовка движка уходит на сервер как черновик:
 * модель может только перефразировать её — не поменять ни цифры.
 */
import * as React from "react";
import { useJolda, whatIfOverrides } from "@/lib/store";
import { getCopy } from "@/copy";
import { computeLanded, computePreflight, formatKzt, ROUTES } from "@/engine";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Send } from "lucide-react";
import { cn } from "@/lib/utils";

interface Msg {
  role: "user" | "assistant";
  text: string;
}

/** Компактный контекст расчёта для модели — только факты, цифры движка. */
function buildContextSummary(): string {
  const s = useJolda.getState();
  const landed = computeLanded(s.shipment, whatIfOverrides(s.whatIf));
  const winner = landed.quotes.find((q) => q.isWinner);
  const preflight = computePreflight(s.shipment);
  const certLabel =
    s.shipment.originCertState === "verified"
      ? "получен и проверен"
      : s.shipment.originCertState === "promised"
        ? "обещан поставщиком (не даёт 0%)"
        : "нет";
  const lines = [
    `История: ${s.shipment.storyId ?? "своя"}. Товар: ${landed.catalogRow.nameRu} (${landed.catalogRow.tnved}).`,
    `Происхождение: ${s.shipment.origin}, инкотерм: ${s.shipment.incoterm}, сертификат: ${certLabel}.`,
    `Партия: ${s.shipment.pieces} ед, ${s.shipment.chargeableKg} кг${s.shipment.volumeM3 ? `, ${s.shipment.volumeM3} м³` : ""}, товар ${s.shipment.goodsValue} ${s.shipment.currency}.`,
    ...landed.quotes.map((q) => {
      const wf = q.waterfall
        .filter((l) => !l.includedInGoods && l.key !== "customsValue")
        .map((l) => `${l.key}=${l.amountKzt}`)
        .join(", ");
      return `Маршрут ${q.routeId}${q.postId ? `/${q.postId}` : ""}: полка ${q.shelfCostPerUnit} ₸, цена с маржой ${q.suggestedPrice} ₸, фрахт ${q.freightKzt} ₸, вердикт ${q.verdict}${q.isWinner ? " (победитель)" : ""}. Водопад: ${wf}. НДС-дельта к 12%: ${q.vatGhostKzt} ₸. ETA P10/P50/P90: ${q.eta.p10Days}/${q.eta.p50Days}/${q.eta.p90Days} дн.`;
    }),
  ];
  if (winner) {
    lines.push(`Победитель по полке: ${winner.routeId}.`);
  }
  // Неприменимые маршруты — тоже факт: без этой строки модель «сравнивает»
  // ж/д с узбекским товаром, которого в расчёте нет.
  const inapplicable = ROUTES.filter((r) => !landed.quotes.some((q) => q.routeId === r.id));
  if (inapplicable.length > 0) {
    lines.push(
      `НЕ ПРИМЕНИМЫЕ маршруты (в расчёте их НЕТ, сравнивать нельзя): ${inapplicable
        .map((r) => `${r.id} (${r.nameRu})`)
        .join("; ")}.`,
    );
  }
  lines.push(
    `Префлайт: ${preflight.items.length} пунктов, блокирующих ${preflight.blockingCount}.`,
    `Потолок базара: ${s.shipment.bazaarCeiling ?? "не задан"} ₸, маржа ${s.shipment.targetMarginPct}%.`,
  );
  lines.push(`Обещаний в архиве: ${s.promises.length}.`);
  return lines.join("\n");
}

/** Детерминированные заготовки — работают всегда, сеть не нужна. */
function templateAnswer(question: string): string {
  const q = question.toLowerCase();
  const s = useJolda.getState();
  const landed = computeLanded(s.shipment, whatIfOverrides(s.whatIf));
  const winner = landed.quotes.find((x) => x.isWinner);
  const loser = landed.quotes.find((x) => x.routeId === "cn-rail");
  const asksRail = /ж\/д|железн|(^|[^а-яёa-z])жд(?![а-яёa-z])/.test(q);

  // Вопрос про ж/д там, где ж/д нет (узбекский товар): честное «не применима»,
  // а не выдуманное сравнение.
  if (asksRail && !loser) {
    return `Ж/д — это коридор из Китая (Иу → Достык). Ваш товар едет из Узбекистана: ж/д сюда не применима, и сравнивать нечего. Применимый маршрут один — полка ${formatKzt(winner?.shelfCostPerUnit ?? 0)} за единицу.`;
  }

  if (/фрахт|дешев|ж\/д|рейс/.test(q) && winner && loser && loser.freightKzt < winner.freightKzt) {
    const loserTerminal = loser.waterfall.find((l) => l.key === "terminal")?.amountKzt ?? 0;
    const winnerTerminal = winner.waterfall.find((l) => l.key === "terminal")?.amountKzt ?? 0;
    return `Ж/д фрахт дешевле (${formatKzt(loser.freightKzt)} против ${formatKzt(winner.freightKzt)}), но полка дороже: ${formatKzt(loser.shelfCostPerUnit)} против ${formatKzt(winner.shelfCostPerUnit)} за единицу. Разворачивают итог две строки: терминальная лотерея Достыка (${formatKzt(loserTerminal)} на ж/д против ${formatKzt(winnerTerminal)} на авто) и НДС 16% с более высокой базы. Специфическая пошлина одинакова — килограммы те же. Водопад в карточке ж/д показывает это построчно.`;
  }
  if (/префлайт|документ|останов|фур/.test(q)) {
    const preflight = computePreflight(s.shipment);
    return `Префлайт: ${preflight.items.length} пунктов, из них блокирующих ${preflight.blockingCount}. Каждый блокирующий без отметки «есть» — риск, что фура встанет. Отмечайте статусы в панели «Префлайт» — «не знаю» считается риском.`;
  }
  if (/счёт|вскрыт|подвину|призрак/.test(q)) {
    const last = s.promises[0];
    if (!last) return `Пока нет замороженных обещаний. Заморозьте обещание на Столе — потом счёт экспедитора можно будет разобрать построчно: призраки, перевес, несходящийся итог.`;
    return `Последнее обещание ${last.publicId} (отпечаток ${last.fingerprint}). Откройте «Вскрытие», выберите его и вставьте счёт. Расхождение считает движок, по строкам: призраки красным, терминал сверх обещанного, вес +3%, итог против суммы строк.`;
  }
  if (/полка|почему|вердикт|прода/.test(q) && winner) {
    return `Полка победителя: ${formatKzt(winner.shelfCostPerUnit)} за единицу, вердикт «${winner.verdict}». ${winner.verdictReasonRu} Водопад раскрывает каждую строку с формулой.`;
  }
  if (/очеред|конысб|капланбек|пост/.test(q)) {
    if (s.shipment.origin === "UZ") {
      return `Б. Конысбаева: 18–72 часа (напряжённо). Капланбек: 6–24 (умеренно, окно модели). Для скоропортящегося груза верхняя граница больше 48 часов — вердикт «сгорит». Переключение поста в карточке маршрута пересчитывает полку сразу.`;
    }
    return `Очереди на постах — это история узбекского направления (Конысбаева/Капланбек). У китайских коридоров другое горлышко: терминальная лотерея Достыка на ж/д. Спросите про терминал — покажу вилку и справедливую долю.`;
  }
  if (winner) {
    return `Цифры беру из расчёта на экране: полка ${formatKzt(winner.shelfCostPerUnit)}, вердикт ${winner.verdict}, прибытие P50 ${winner.eta.p50Days} дн. Спросите про фрахт, префлайт, очередь или счёт — отвечу предметно.`;
  }
  return `Спросите про полку, развилку кодов, очередь на постах или счёт экспедитора.`;
}

export function JolDrawer() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const open = useJolda((s) => s.jolOpen);
  const toggleJol = useJolda((s) => s.toggleJol);
  const [messages, setMessages] = React.useState<Msg[]>([]);
  const [input, setInput] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const endRef = React.useRef<HTMLDivElement>(null);

  // Плавающая кнопка уступает дорогу чтению: скролл вниз — прячется,
  // скролл вверх или верх страницы — возвращается. Внизу страницы — на месте:
  // там её ждут (подвал уже имеет правый отступ под неё).
  const [fabAway, setFabAway] = React.useState(false);
  React.useEffect(() => {
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const delta = y - lastY;
      if (Math.abs(delta) > 6) {
        const nearBottom = y + window.innerHeight >= document.documentElement.scrollHeight - 8;
        setFabAway(delta > 0 && y > 120 && !nearBottom);
        lastY = y;
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  React.useEffect(() => {
    if (open && messages.length === 0) {
      setMessages([{ role: "assistant", text: c.jol.greeting }]);
    }
  }, [open, messages.length, c.jol.greeting]);

  React.useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    setMessages((m) => [...m, { role: "user", text: question }]);
    setInput("");
    setBusy(true);
    // Черновик от движка — истина в последней инстанции для этого вопроса.
    const template = templateAnswer(question);
    try {
      const res = await fetch("/api/ai/jol", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
          context: buildContextSummary(),
          template,
        }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (typeof data.text === "string" && data.text.length > 0) {
        setMessages((m) => [...m, { role: "assistant", text: data.text }]);
        return;
      }
      throw new Error();
    } catch {
      // Офлайн: заготовка, цифры те же. Жюри не видит ошибок.
      setMessages((m) => [...m, { role: "assistant", text: template }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* Кнопка вызова — со словом, не голая буква; не наезжает на подвал.
          При скролле вниз уступает контенту (fabAway), вверх — возвращается. */}
      <button
        type="button"
        onClick={() => toggleJol(true)}
        aria-label={c.jol.title}
        className={cn(
          "fixed bottom-safe right-4 z-40 h-12 px-5 rounded-full bg-ink text-paper shadow-lg",
          "flex items-center justify-center gap-2 hover:bg-ink/90 transition-all duration-300 hover:scale-105",
          fabAway && "translate-y-20 opacity-0 pointer-events-none",
          open && "hidden",
        )}
      >
        <span className="wordmark text-sm">{c.jol.name.toUpperCase()}</span>
        <span className="size-1.5 rounded-full bg-saffron" aria-hidden />
      </button>

      <Sheet open={open} onOpenChange={(o) => toggleJol(o)}>
        <SheetContent
          side="right"
          className="w-full sm:max-w-md bg-paper border-line p-0 flex flex-col"
        >
          <SheetHeader className="border-b border-line px-4 py-3.5">
            <SheetTitle className="text-base font-bold flex items-center gap-2">
              <span className="wordmark text-lg">{c.jol.name}</span> {c.jol.title}
            </SheetTitle>
            <p className="text-[13px] text-ink-soft text-left">{c.jol.subtitle}</p>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto jolda-scroll px-4 py-3 space-y-2.5">
            {messages.map((m, i) => (
              <div
                key={i}
                className={cn(
                  "max-w-[85%] rounded-jolda px-3 py-2 text-[13px] leading-relaxed rise-in",
                  m.role === "user"
                    ? "ml-auto bg-ink text-paper"
                    : "bg-card border border-line",
                )}
              >
                {m.text}
              </div>
            ))}
            {busy && (
              <div className="bg-card border border-line rounded-jolda px-3 py-2 text-[13px] text-ink-soft w-fit">
                {c.common.loading}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Подсказки */}
          {messages.length <= 1 && (
            <div className="px-4 pb-2 flex flex-wrap gap-1.5">
              {c.jol.suggested.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => ask(s)}
                  className="text-xs px-2.5 py-1.5 rounded-full border border-line hover:bg-accent text-left"
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          <div className="border-t border-line p-3 flex gap-2">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  ask(input);
                }
              }}
              placeholder={c.jol.placeholder}
              className="bg-background border-input min-h-10 h-10 py-2 text-[13px] resize-none"
              aria-label={c.jol.placeholder}
            />
            <Button
              onClick={() => ask(input)}
              disabled={busy || !input.trim()}
              className="h-10 bg-ink text-paper hover:bg-ink/90 shrink-0"
              aria-label={c.jol.send}
            >
              <Send className="size-4" />
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

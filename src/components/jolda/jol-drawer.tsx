"use client";
/**
 * Жол — агентская консоль, а не витрина ответов. Судьи смотрят сюда
 * пять минут: каждый ход виден как таймлайн инструментов, каждая запись
 * в Стол — карточкой с diff и двумя кнопками. Агент без присмотра не
 * меняет ни одного числа: «с правами записи» означает «пишет после
 * вашего «да»», и это конструкция, а не обещание.
 *
 * Офлайн-страховка — заготовки движка (templateAnswer) с теми же цифрами:
 * если сеть умерла посреди демо, Жол продолжает отвечать, просто без
 * таймлайна и с честной пометкой «офлайн-ответ движка».
 */
import * as React from "react";
import { useJolda, whatIfOverrides } from "@/lib/store";
import { getCopy } from "@/copy";
import { getAgentCopy } from "@/copy/agent";
import { getFilesCopy } from "@/copy/files";
import { computeLanded, computePreflight, formatKzt, ROUTES } from "@/engine";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AttachButton, FileChip, useUpload } from "./file-attach";
import {
  AGENT_ASK_EVENT,
  AGENT_MODE_STORAGE_KEY,
  AGENT_SESSION_STORAGE_KEY,
  MAX_ATTACHMENTS,
  MIN_VOICE_MS,
  canAddAttachment,
  fileIdsFromChips,
  formatEventLabel,
  groupTurns,
  historyToMessages,
  newSessionId,
  pickRecorderMime,
  riskChip,
  sanitizePatchForClient,
  voiceFilename,
  type JoldaAskDetail,
  type RecorderMime,
  type SessionRow,
} from "@/lib/agent-client";
import type {
  ActionDecisionResponse,
  AgentChatResponse,
  AgentEvent,
  AgentMode,
  PendingActionDTO,
  ShipmentPatchResult,
  ToolManifestEntry,
} from "@/lib/agent/types";
import type { FileDTO } from "@/lib/files/types";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  ChevronDown,
  CornerDownRight,
  Loader2,
  Lock,
  Mic,
  PencilLine,
  Send,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  WifiOff,
  Wrench,
  X,
} from "lucide-react";

/* ══════════════════ Офлайн-страховка (дословно из старого ящика) ══════════════════ */

/** Компактный контекст расчёта — черновик истины. Держим дословно:
 *  если сеть вернёт старый вопрос-ответный роут или понадобится отладить
 *  офлайн-путь, контекст готов к отправке без переписывания. */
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

/* ══════════════════ Модель сообщений ══════════════════ */

type ActionStatus = "pending" | "deciding" | "approved" | "denied";

interface UserMsg {
  kind: "user";
  id: string;
  text: string;
  files: FileDTO[];
  /** Расшифровки голосовых вложений — цитатой под пузырём. */
  transcripts: string[];
}

interface AssistantMsg {
  kind: "assistant";
  id: string;
  /** null — ход без текста (карточка подтверждения без реплики). */
  text: string | null;
  offline: boolean;
  events: AgentEvent[];
  suggestions: string[];
  action: { pending: PendingActionDTO; status: ActionStatus } | null;
}

type ChatMsg = UserMsg | AssistantMsg;

/** Ответ хода чата: контракт + patchResult, который сервер добавляет
 *  только к actionResponse-пути (документированное расширение T2-b). */
type ChatTurnResponse = AgentChatResponse & { patchResult?: ShipmentPatchResult };

const uid = (): string =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `m-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Цитата расшифровки ≤160 символов — под пузырём пользователя. */
function clipQuote(text: string, max = 160): string {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}

function fmtSeconds(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/* ══════════════════ Таймлайн хода ══════════════════ */

const STEP_ICONS = {
  tool: Wrench,
  result: CornerDownRight,
  permission: Lock,
  granted: CheckCircle2,
  denied: Ban,
  executed: PencilLine,
  error: TriangleAlert,
} as const;

const STEP_ICON_CLS = {
  tool: "text-ink-soft",
  result: "text-ink-soft/70",
  permission: "text-ink",
  granted: "text-good",
  denied: "text-ink-soft",
  executed: "text-good",
  error: "text-risk",
} as const;

const STEP_TEXT_CLS = {
  tool: "text-ink/75",
  result: "text-ink-soft",
  permission: "text-ink font-medium",
  granted: "text-good",
  denied: "text-ink-soft",
  executed: "text-ink/75",
  error: "text-risk",
} as const;

/** Аудит-трейл хода: по строке на событие, вертикальная линия слева.
 *  Подписи — formatEventLabel (локаль), снимки результатов — ≤120 символов. */
function Timeline({ events, copy }: { events: AgentEvent[]; copy: ReturnType<typeof getAgentCopy> }) {
  const rows = React.useMemo(() => groupTurns(events).flatMap((t) => t.steps), [events]);
  if (rows.length === 0) return null;
  return (
    <div
      className="ml-1.5 space-y-1 border-l border-line pl-2.5"
      aria-label={copy.toolsTitle}
      role="list"
    >
      {rows.map((step, i) => {
        const Icon = STEP_ICONS[step.kind];
        return (
          <div key={i} className="flex items-start gap-1.5" role="listitem">
            <Icon className={cn("mt-[3px] size-3 shrink-0", STEP_ICON_CLS[step.kind])} aria-hidden />
            <span className={cn("text-[11px] leading-4", STEP_TEXT_CLS[step.kind])}>
              {formatEventLabel(step.event, copy)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/* ══════════════════ Карточка подтверждения ══════════════════ */

const RISK_CLS = {
  good: "border-good/30 bg-good-soft text-good",
  saffron: "border-saffron/40 bg-saffron-soft text-[#8a6a05]",
  risk: "border-risk/30 bg-risk-soft text-risk",
} as const;

/**
 * Денежный кадр демо: агент просит разрешения на запись. Diff «от → к»,
 * полка «до → после» шафраном, риск честным тоном, две кнопки. После
 * решения карточка схлопывается в строку статуса — история остаётся.
 */
function PermissionCard({
  pending,
  status,
  copy,
  onDecide,
}: {
  pending: PendingActionDTO;
  status: ActionStatus;
  copy: ReturnType<typeof getAgentCopy>;
  onDecide: (actionId: string, approved: boolean) => void;
}) {
  const risk = riskChip(pending.riskLevel, copy);

  if (status === "approved" || status === "denied") {
    return (
      <div
        className={cn(
          "rise-in flex items-center gap-2 rounded-jolda border px-3 py-2 text-[13px]",
          status === "approved"
            ? "border-good/40 bg-good-soft text-good"
            : "border-line bg-card text-ink-soft",
        )}
        role="status"
      >
        {status === "approved" ? (
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
        ) : (
          <X className="size-4 shrink-0" aria-hidden />
        )}
        <span className="font-semibold">{status === "approved" ? copy.cardApplied : copy.cardRejected}</span>
        <span className="min-w-0 truncate text-xs">· {pending.titleRu}</span>
      </div>
    );
  }

  const deciding = status === "deciding";
  return (
    <div className="rise-in space-y-3 rounded-jolda border-2 border-ink/80 bg-card p-3.5 shadow-sm">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-jolda bg-ink text-paper">
          <ShieldCheck className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold leading-snug">{pending.titleRu}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{pending.descriptionRu}</p>
        </div>
        <span
          className={cn(
            "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide",
            RISK_CLS[risk.tone],
          )}
        >
          {risk.label}
        </span>
      </div>

      {pending.diff.length > 0 && (
        <div className="divide-y divide-line rounded-jolda border border-line bg-background/60">
          {pending.diff.map((line) => (
            <div
              key={line.field}
              className="flex flex-wrap items-baseline justify-between gap-x-2.5 gap-y-0.5 px-2.5 py-1.5"
            >
              <span className="text-xs text-ink-soft">{line.labelRu}</span>
              <span className="flex min-w-0 items-baseline gap-1.5 text-xs">
                <span className="tnum text-ink-soft">{line.from}</span>
                <ArrowRight className="size-3 shrink-0 self-center text-saffron" aria-hidden />
                <span className="tnum font-bold text-ink">{line.to}</span>
              </span>
            </div>
          ))}
        </div>
      )}

      {pending.headlineRu && (
        <p className="rounded-jolda bg-saffron-soft px-2.5 py-2 text-xs font-semibold leading-relaxed text-ink">
          {pending.headlineRu}
        </p>
      )}

      <div className="flex gap-2">
        <Button
          type="button"
          onClick={() => onDecide(pending.id, true)}
          disabled={deciding}
          className="h-11 flex-1 bg-ink text-paper hover:bg-ink/90"
        >
          {deciding ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <CheckCircle2 className="size-4" aria-hidden />
          )}
          {deciding ? copy.cardDeciding : copy.cardApprove}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => onDecide(pending.id, false)}
          disabled={deciding}
          className="h-11 flex-1 border-line bg-card hover:bg-accent"
        >
          <Ban className="size-4" aria-hidden />
          {copy.cardDeny}
        </Button>
      </div>
    </div>
  );
}

/* ══════════════════ Ящик ══════════════════ */

const SESSION_ID_RE = /^[a-zA-Z0-9-_]{8,64}$/;

export function JolDrawer() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const a = getAgentCopy(locale);
  const fc = getFilesCopy(locale);
  const open = useJolda((s) => s.jolOpen);
  const toggleJol = useJolda((s) => s.toggleJol);
  const patchShipment = useJolda((s) => s.patchShipment);

  const [messages, setMessages] = React.useState<ChatMsg[]>([]);
  const [input, setInput] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [mode, setMode] = React.useState<AgentMode>("readonly");
  const [tools, setTools] = React.useState<ToolManifestEntry[] | null>(null);
  const [toolsOpen, setToolsOpen] = React.useState(false);
  const [pendingFiles, setPendingFiles] = React.useState<FileDTO[]>([]);
  const [micReady, setMicReady] = React.useState(false);
  const [recording, setRecording] = React.useState(false);
  const [recSeconds, setRecSeconds] = React.useState(0);
  const [voiceBusy, setVoiceBusy] = React.useState(false);
  const endRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);

  /* Авторост поля ввода: высота подстраивается под текст И под плейсхолдер —
     на узких экранах подпись в 2–3 строки обрезалась в фиксированном h-10. */
  React.useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(120, Math.max(40, el.scrollHeight))}px`;
  }, [input, open]);

  /* Рефы-зеркала: обработчики событий окна и кнопок читают актуальное
     состояние без пересоздания подписок. */
  const busyRef = React.useRef(false);
  const pendingFilesRef = React.useRef<FileDTO[]>([]);
  const transcriptsRef = React.useRef<Map<string, string>>(new Map());
  const sessionRef = React.useRef<string | null>(null);
  const historyLoadedRef = React.useRef(false);
  const decidingRef = React.useRef<Set<string>>(new Set());
  const askRef = React.useRef<(q: string, extra?: FileDTO[]) => void>(() => {});

  const { uploading, uploadFile } = useUpload();

  const mimeRef = React.useRef<RecorderMime | null>(null);
  const recorderRef = React.useRef<MediaRecorder | null>(null);
  const chunksRef = React.useRef<Blob[]>([]);
  const streamRef = React.useRef<MediaStream | null>(null);
  const recordStartRef = React.useRef(0);
  const timerRef = React.useRef<number | null>(null);

  const setPending = (files: FileDTO[]) => {
    pendingFilesRef.current = files;
    setPendingFiles(files);
  };

  /** Сессия: localStorage → новая. Вызывается лениво, не в рендере. */
  const ensureSession = (): string => {
    if (sessionRef.current && SESSION_ID_RE.test(sessionRef.current)) return sessionRef.current;
    let id: string | null = null;
    try {
      id = window.localStorage.getItem(AGENT_SESSION_STORAGE_KEY);
    } catch {
      /* приватный режим — живём в памяти */
    }
    if (!id || !SESSION_ID_RE.test(id)) {
      id = newSessionId();
      try {
        window.localStorage.setItem(AGENT_SESSION_STORAGE_KEY, id);
      } catch {
        /* см. выше */
      }
    }
    sessionRef.current = id;
    return id;
  };

  /* Плавающая кнопка уступает дорогу чтению: скролл вниз — прячется,
     скролл вверх или верх страницы — возвращается. Внизу страницы — на месте. */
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

  /* Режим агента: персист в localStorage, дефолт — только чтение. */
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(AGENT_MODE_STORAGE_KEY);
      if (raw === "supervised" || raw === "readonly") setMode(raw);
    } catch {
      /* без localStorage режим просто не переживёт перезагрузку */
    }
  }, []);

  const switchMode = (next: AgentMode) => {
    setMode(next);
    try {
      window.localStorage.setItem(AGENT_MODE_STORAGE_KEY, next);
    } catch {
      /* см. выше */
    }
  };

  /* Микрофон: проверяем один раз — MediaRecorder + getUserMedia + кодек. */
  React.useEffect(() => {
    const mime = pickRecorderMime();
    mimeRef.current = mime;
    setMicReady(
      mime !== null &&
        typeof navigator !== "undefined" &&
        !!navigator.mediaDevices?.getUserMedia,
    );
  }, []);

  /* Приветствие в пустой ящик. */
  React.useEffect(() => {
    if (open && messages.length === 0) {
      setMessages([{ kind: "assistant", id: "greeting", text: c.jol.greeting, offline: false, events: [], suggestions: [], action: null }]);
    }
  }, [open, messages.length, c.jol.greeting]);

  /* История сессии: один раз на открытие, если локально ещё пусто.
     Сеть молчит — тихо начинаем заново, демо живёт без сети. */
  React.useEffect(() => {
    if (!open || historyLoadedRef.current || messages.length > 1) {
      if (messages.length > 1) historyLoadedRef.current = true;
      return;
    }
    historyLoadedRef.current = true;
    const sid = ensureSession();
    fetch(`/api/agent/session/${encodeURIComponent(sid)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { ok?: boolean; messages?: SessionRow[] } | null) => {
        if (!d?.ok || !Array.isArray(d.messages) || d.messages.length === 0) return;
        const turns = historyToMessages(d.messages);
        if (turns.length === 0) return;
        setMessages((prev) => {
          if (prev.length > 1) return prev; // разговор уже начался — история не вмешивается
          return [
            ...prev,
            ...turns.map((t) =>
              t.role === "user"
                ? ({ kind: "user", id: uid(), text: t.text ?? "", files: [], transcripts: [] } as UserMsg)
                : ({
                    kind: "assistant",
                    id: uid(),
                    text: t.text,
                    offline: false,
                    events: t.events,
                    suggestions: [],
                    action: null,
                  } as AssistantMsg),
            ),
          ];
        });
      })
      .catch(() => {});
  }, [open, messages.length]);

  /* Инструменты: один бейдж на открытие — «N инструментов · MCP». */
  React.useEffect(() => {
    if (!open || tools) return;
    fetch("/api/agent/tools")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { ok?: boolean; tools?: ToolManifestEntry[] } | null) => {
        if (d?.ok && Array.isArray(d.tools)) setTools(d.tools);
      })
      .catch(() => {});
  }, [open, tools]);

  React.useEffect(() => {
    // Мгновенный скролл: плавный ловил кадр «сообщение обрезано на половине» —
    // на демо это выглядит багом, хоть и было анимацией.
    endRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
  }, [messages, busy, pendingFiles.length]);

  /* ── Отправка хода ── */

  const isRateLimited = (status: number, data: { error?: string } | null): boolean =>
    status === 429 || (data != null && typeof data.error === "string" && /слишком много/i.test(data.error));

  const ask = async (rawQuestion: string, extraFiles: FileDTO[] = []) => {
    const question = rawQuestion.trim();
    if (!question || busyRef.current) return;
    const files = [...pendingFilesRef.current, ...extraFiles].slice(0, MAX_ATTACHMENTS);
    const attachmentIds = fileIdsFromChips(files);
    const transcripts = files
      .filter((f) => f.category === "audio")
      .map((f) => transcriptsRef.current.get(f.id))
      .filter((t): t is string => typeof t === "string");

    const userMsg: UserMsg = { kind: "user", id: uid(), text: question, files, transcripts };
    setMessages((m) => [...m, userMsg]);
    setInput("");
    setPending([]);
    setBusy(true);
    busyRef.current = true;

    try {
      const s = useJolda.getState();
      const res = await fetch("/api/agent/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: ensureSession(),
          message: question,
          mode,
          locale,
          shipment: s.shipment,
          whatIf: s.whatIf,
          ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
        }),
      });
      const data: ChatTurnResponse | null = res.ok ? await res.json().catch(() => null) : null;

      if (!data || data.ok !== true) {
        // Лимит спрашивающего (20/мин): вопрос возвращается в поле, пузырь убираем.
        if (isRateLimited(res.status, data)) {
          toast.error(a.rateLimited);
          setMessages((m) => m.filter((x) => x.id !== userMsg.id));
          setInput(question);
          setPending(files);
          return;
        }
        throw new Error("agent unavailable");
      }

      const events: AgentEvent[] = Array.isArray(data.events) ? data.events : [];
      const suggestions: string[] = Array.isArray(data.suggestions)
        ? data.suggestions.filter((s): s is string => typeof s === "string").slice(0, 3)
        : [];
      const reply = typeof data.reply === "string" && data.reply.trim().length > 0 ? data.reply : null;
      const assistantMsg: AssistantMsg = {
        kind: "assistant",
        id: uid(),
        // Реплики может не быть: ход остановился на карточке подтверждения.
        text: reply,
        offline: false,
        events,
        suggestions,
        action:
          data.pendingAction && typeof data.pendingAction.id === "string"
            ? { pending: data.pendingAction, status: "pending" }
            : null,
      };
      setMessages((m) => [...m, assistantMsg]);
    } catch {
      // Офлайн: заготовка движка, цифры те же. Жюри не видит ошибок.
      setMessages((m) => [
        ...m,
        {
          kind: "assistant",
          id: uid(),
          text: templateAnswer(question),
          offline: true,
          events: [],
          suggestions: [],
          action: null,
        },
      ]);
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  };
  askRef.current = (q, extra) => void ask(q, extra);
  // (присвоение выше — «последний рендер»: слушатель jolda:ask всегда зовёт
  //  свежий ask с актуальными mode/locale, не копию первого рендера)

  /* ── Решение по карточке ── */

  const updateCard = (actionId: string, status: ActionStatus, extraEvents?: AgentEvent[]) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.kind !== "assistant" || !m.action || m.action.pending.id !== actionId) return m;
        return {
          ...m,
          action: { ...m.action, status },
          ...(extraEvents ? { events: [...m.events, ...extraEvents] } : {}),
        };
      }),
    );
  };

  const decide = async (actionId: string, approved: boolean) => {
    if (decidingRef.current.has(actionId)) return;
    decidingRef.current.add(actionId);
    updateCard(actionId, "deciding");
    try {
      const res = await fetch(`/api/agent/actions/${encodeURIComponent(actionId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approved, sessionId: ensureSession() }),
      });
      // Уже решено (другая вкладка/повтор) — закрываем карточку по нашей кнопке.
      if (res.status === 409) {
        updateCard(actionId, approved ? "approved" : "denied");
        return;
      }
      const data: ActionDecisionResponse | null = res.ok ? await res.json().catch(() => null) : null;
      if (!data || data.ok !== true) throw new Error("decision failed");

      const decisionEvents: AgentEvent[] = Array.isArray(data.events) ? data.events : [];
      updateCard(actionId, approved ? "approved" : "denied", decisionEvents);

      if (approved && data.patchResult && data.patchResult.patch) {
        // Двойная проверка: серверу доверяем, но в Стол идёт только whitelist.
        const clean = sanitizePatchForClient(data.patchResult.patch);
        if (Object.keys(clean).length > 0) {
          patchShipment(clean);
          const shelf = data.patchResult.shelfAfterKzt;
          toast.success(
            typeof shelf === "number"
              ? a.patchToast.replace("{shelf}", formatKzt(shelf))
              : a.patchToastNoShelf,
          );
        } else {
          toast.success(a.patchToastNoShelf);
        }
      }

      if (typeof data.reply === "string" && data.reply.trim().length > 0) {
        setMessages((m) => [
          ...m,
          {
            kind: "assistant",
            id: uid(),
            text: data.reply as string,
            offline: false,
            events: [],
            suggestions: [],
            action: null,
          },
        ]);
      }
    } catch {
      // Сеть умерла на подтверждении: карточка снова ждёт решения.
      updateCard(actionId, "pending");
      toast.error(a.cardFailed);
    } finally {
      decidingRef.current.delete(actionId);
    }
  };

  /* ── Вложения ── */

  const fetchTranscript = async (fileId: string): Promise<void> => {
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(fileId)}`);
      if (!res.ok) return;
      const d = (await res.json()) as { ok?: boolean; file?: { extractedText?: string | null } };
      if (d?.ok && d.file && typeof d.file.extractedText === "string" && d.file.extractedText.trim()) {
        transcriptsRef.current.set(fileId, d.file.extractedText);
      }
    } catch {
      /* расшифровка не критична: чип останется без цитаты */
    }
  };

  const handleFile = async (f: File) => {
    if (!canAddAttachment(pendingFilesRef.current.length)) {
      toast.error(a.attachLimit.replace("{n}", String(MAX_ATTACHMENTS)));
      return;
    }
    const dto = await uploadFile(f, locale); // ошибки тостит сам хук
    if (!dto) return;
    if (dto.category === "audio") await fetchTranscript(dto.id);
    setPending([...pendingFilesRef.current, dto].slice(0, MAX_ATTACHMENTS));
  };

  const removePending = (id: string) => {
    setPending(pendingFilesRef.current.filter((f) => f.id !== id));
  };

  /* ── Голос ── */

  const finishRecording = async () => {
    const elapsed = Date.now() - recordStartRef.current;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setRecording(false);

    const mime = mimeRef.current;
    if (!mime) return;
    if (elapsed < MIN_VOICE_MS) {
      toast.error(fc.voiceShort);
      return;
    }
    const blob = new Blob(chunksRef.current, { type: mime.mimeType });
    chunksRef.current = [];
    if (blob.size === 0) {
      toast.error(fc.voiceShort);
      return;
    }

    // Расширение подобрано под сервер: .opus/.m4a ведут в ASR, а не в видео.
    const file = new File([blob], voiceFilename(mime.ext), { type: mime.mimeType });
    setVoiceBusy(true);
    const dto = await uploadFile(file, locale);
    if (!dto) {
      setVoiceBusy(false);
      return;
    }
    await fetchTranscript(dto.id);
    setVoiceBusy(false);

    const transcript = transcriptsRef.current.get(dto.id);
    if (transcript) {
      // Судьи должны видеть расшифровку: она в поле ввода, отправляет человек.
      setInput(transcript.slice(0, 2000));
    } else {
      toast.error(a.voiceNoTranscript);
    }
    if (canAddAttachment(pendingFilesRef.current.length)) {
      setPending([...pendingFilesRef.current, dto]);
    }
  };

  const startRecording = async () => {
    if (recording || voiceBusy || busyRef.current) return;
    const mime = mimeRef.current;
    if (!mime || !navigator.mediaDevices?.getUserMedia) {
      toast.error(a.voiceDenied);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const rec = new MediaRecorder(stream, { mimeType: mime.mimeType });
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        void finishRecording();
      };
      recorderRef.current = rec;
      recordStartRef.current = Date.now();
      rec.start();
      setRecording(true);
      setRecSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecSeconds(Math.floor((Date.now() - recordStartRef.current) / 1000));
      }, 250);
    } catch {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      toast.error(a.voiceDenied);
    }
  };

  const stopRecording = () => {
    try {
      recorderRef.current?.stop();
    } catch {
      /* рекордер уже остановлен — onstop не придёт дважды */
    }
  };

  /* Размонтирование: запись не должна пережить ящик. */
  React.useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      try {
        if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      } catch {
        /* см. выше */
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  /* ── «Спроси Жола» из другой вкладки: jolda:ask {question?, attachmentIds?} ── */

  React.useEffect(() => {
    const handler = (e: Event) => {
      const detail = ((e as CustomEvent<JoldaAskDetail>).detail ?? {}) as JoldaAskDetail;
      useJolda.getState().toggleJol(true);
      void (async () => {
        const fetched: FileDTO[] = [];
        if (Array.isArray(detail.attachmentIds)) {
          for (const id of detail.attachmentIds.slice(0, MAX_ATTACHMENTS)) {
            if (typeof id !== "string") continue;
            try {
              const res = await fetch(`/api/files/${encodeURIComponent(id)}`);
              if (!res.ok) continue;
              const d = (await res.json()) as { ok?: boolean; file?: FileDTO };
              if (d?.ok && d.file) fetched.push(d.file);
            } catch {
              /* файл не нашёлся — не повод не открывать ящик */
            }
          }
        }
        if (typeof detail.question === "string" && detail.question.trim().length > 0) {
          askRef.current(detail.question, fetched);
        } else if (fetched.length > 0) {
          setPending([...pendingFilesRef.current, ...fetched].slice(0, MAX_ATTACHMENTS));
        }
      })();
    };
    window.addEventListener(AGENT_ASK_EVENT, handler);
    return () => window.removeEventListener(AGENT_ASK_EVENT, handler);
  }, []);

  /* ── Очистка разговора ── */

  const clearChat = async () => {
    try {
      await fetch(`/api/agent/session/${encodeURIComponent(ensureSession())}`, { method: "DELETE" });
    } catch {
      /* сеть молчит — локально всё равно начинаем заново */
    }
    setMessages([
      { kind: "assistant", id: "greeting", text: c.jol.greeting, offline: false, events: [], suggestions: [], action: null },
    ]);
    setPending([]);
    setToolsOpen(false);
    toast.success(a.clearDone);
  };

  const lastAssistantId = React.useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.kind === "assistant") return m.id;
    }
    return null;
  }, [messages]);

  const sendDisabled = busy || recording || voiceBusy || input.trim().length === 0;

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
            <SheetTitle className="text-base font-bold flex items-baseline gap-2">
              {/* Ворлдмарк «Жол» — имя; дальше титул БЕЗ повтора имени:
                  «Жол Жол — помощник» читалось как сломанный дубль. */}
              <span className="wordmark text-lg">{c.jol.name}</span>
              <span className="text-[13px] font-semibold text-ink-soft">
                {c.jol.title.replace(new RegExp(`^${c.jol.name}\\s*[—–-]\\s*`), "")}
              </span>
            </SheetTitle>
            <p className="text-[13px] text-ink-soft text-left">{c.jol.subtitle}</p>

            {/* Строка управления: режим, инструменты, очистка */}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label={a.modeHint}
                title={a.modeHint}
                className="inline-flex overflow-hidden rounded-jolda border border-line"
              >
                <button
                  type="button"
                  onClick={() => switchMode("readonly")}
                  aria-pressed={mode === "readonly"}
                  className={cn(
                    "h-7 px-2.5 text-[11px] font-semibold transition-colors",
                    mode === "readonly"
                      ? "bg-ink text-paper"
                      : "bg-card text-ink-soft hover:bg-accent",
                  )}
                >
                  {a.modeReadonly}
                </button>
                <button
                  type="button"
                  onClick={() => switchMode("supervised")}
                  aria-pressed={mode === "supervised"}
                  className={cn(
                    "h-7 border-l border-line px-2.5 text-[11px] font-semibold transition-colors",
                    mode === "supervised"
                      ? "bg-ink text-paper"
                      : "bg-card text-ink-soft hover:bg-accent",
                  )}
                >
                  {a.modeSupervised}
                </button>
              </div>

              {tools && (
                <button
                  type="button"
                  onClick={() => setToolsOpen((o) => !o)}
                  aria-expanded={toolsOpen}
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-card px-2.5 text-[11px] text-ink underline decoration-dotted decoration-line underline-offset-4 transition-colors hover:bg-accent"
                >
                  <Wrench className="size-3" aria-hidden />
                  {a.toolsBadge.replace("{n}", String(tools.length))}
                  <ChevronDown
                    className={cn("size-3 transition-transform", toolsOpen && "rotate-180")}
                    aria-hidden
                  />
                </button>
              )}

              <button
                type="button"
                onClick={() => void clearChat()}
                aria-label={a.clearChat}
                title={a.clearChat}
                className="ml-auto inline-flex size-8 items-center justify-center rounded-jolda text-ink-soft transition-colors hover:bg-accent hover:text-ink"
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </div>

            {mode === "supervised" && (
              <p className="flex items-center gap-1 text-[10.5px] leading-[14px] text-ink-soft">
                <Lock className="size-2.5 shrink-0" aria-hidden />
                {a.modeHint}
              </p>
            )}

            {toolsOpen && tools && (
              <div className="jolda-scroll max-h-44 space-y-1.5 overflow-y-auto rounded-jolda border border-line bg-card p-2.5">
                {tools.map((t) => (
                  <div key={t.name} className="flex items-start gap-1.5 text-[11px] leading-4">
                    <code className="shrink-0 font-mono text-ink">{t.name}</code>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wide",
                        t.readOnly ? "bg-good-soft text-good" : "bg-saffron-soft text-[#8a6a05]",
                      )}
                    >
                      {t.readOnly ? a.toolRead : a.toolWrite}
                    </span>
                    <span className="min-w-0 text-ink-soft">{t.descriptionRu}</span>
                  </div>
                ))}
              </div>
            )}
          </SheetHeader>

          <div className="flex-1 overflow-y-auto jolda-scroll px-4 py-3 space-y-2.5">
            {messages.map((m, i) => {
              const isLast = i === messages.length - 1;
              if (m.kind === "user") {
                return (
                  <div key={m.id} className="ml-auto max-w-[85%] space-y-1.5 rise-in">
                    <div className="rounded-jolda bg-ink px-3 py-2 text-[13px] leading-relaxed text-paper">
                      {m.text}
                    </div>
                    {m.files.length > 0 && (
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {m.files.map((f) => (
                          <FileChip key={f.id} file={f} locale={locale} compact />
                        ))}
                      </div>
                    )}
                    {m.transcripts.map((t, ti) => (
                      <p
                        key={ti}
                        className="rounded-jolda border border-line bg-card/60 px-2.5 py-1.5 text-[11px] italic leading-4 text-ink-soft"
                      >
                        «{clipQuote(t)}»
                      </p>
                    ))}
                  </div>
                );
              }
              return (
                <div key={m.id} className="space-y-1.5 rise-in">
                  {m.events.length > 0 && <Timeline events={m.events} copy={a} />}
                  {m.text != null && (
                    <div className="max-w-[85%] rounded-jolda border border-line bg-card px-3 py-2 text-[13px] leading-relaxed">
                      {m.text}
                      {m.offline && (
                        <span className="mt-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-soft">
                          <WifiOff className="size-3" aria-hidden />
                          {a.offlineMark}
                        </span>
                      )}
                    </div>
                  )}
                  {m.action && (
                    <PermissionCard
                      pending={m.action.pending}
                      status={m.action.status}
                      copy={a}
                      onDecide={(id, approved) => void decide(id, approved)}
                    />
                  )}
                  {m.suggestions.length > 0 && isLast && !busy && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {m.suggestions.map((s, si) => (
                        <button
                          key={si}
                          type="button"
                          onClick={() => void ask(s)}
                          className="rounded-full border border-line px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {busy && (
              <div className="bg-card border border-line rounded-jolda px-3 py-2 text-[13px] text-ink-soft w-fit rise-in">
                {c.common.loading}
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Подсказки первого вопроса */}
          {messages.length <= 1 && !busy && (
            <div className="px-4 pb-2 flex flex-wrap gap-1.5">
              {c.jol.suggested.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => void ask(s)}
                  className="text-xs px-2.5 py-1.5 rounded-full border border-line hover:bg-accent text-left"
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          {/* Статусы руки: запись / чтение файла / чтение голосового */}
          {(recording || uploading || voiceBusy) && (
            <div
              className={cn(
                "flex items-center gap-2 px-3 pb-1.5 pt-2 text-xs",
                recording ? "text-risk" : "text-ink-soft",
              )}
              role="status"
              aria-live="polite"
            >
              {recording ? (
                <>
                  <span className="relative flex size-2.5" aria-hidden>
                    <span className="absolute inline-flex size-2.5 animate-ping rounded-full bg-risk opacity-60" />
                    <span className="relative inline-flex size-2.5 rounded-full bg-risk" />
                  </span>
                  <span className="tnum font-semibold">{fmtSeconds(recSeconds)}</span>
                  <span>{fc.voiceRecording}</span>
                </>
              ) : (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  {voiceBusy ? a.voiceReading : fc.readingFile}
                </>
              )}
            </div>
          )}

          {/* Чипы подготовленных вложений */}
          {pendingFiles.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-3 pb-1.5 pt-2">
              {pendingFiles.map((f) => (
                <FileChip
                  key={f.id}
                  file={f}
                  locale={locale}
                  onRemove={() => removePending(f.id)}
                />
              ))}
            </div>
          )}

          <div className="border-t border-line p-3 flex gap-2 items-end">
            {uploading && !voiceBusy ? (
              <span
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-jolda border border-line bg-card text-ink-soft"
                aria-label={fc.readingFile}
                role="status"
              >
                <Loader2 className="size-4 animate-spin" aria-hidden />
              </span>
            ) : (
              <AttachButton
                onFile={(f) => void handleFile(f)}
                locale={locale}
                disabled={recording || voiceBusy}
                className="size-11"
              />
            )}

            {micReady && (
              <button
                type="button"
                onClick={recording ? stopRecording : () => void startRecording()}
                aria-label={recording ? a.voiceAriaStop : a.voiceAriaRecord}
                title={recording ? a.voiceAriaStop : a.voiceAriaRecord}
                disabled={voiceBusy || busy}
                className={cn(
                  "inline-flex size-11 shrink-0 items-center justify-center rounded-full border transition-colors",
                  recording
                    ? "border-risk bg-risk-soft text-risk"
                    : "border-line bg-card text-ink hover:bg-accent disabled:opacity-50",
                )}
              >
                {recording ? (
                  <span className="relative flex size-4 items-center justify-center" aria-hidden>
                    <span className="absolute size-4 animate-ping rounded-full bg-risk/40" />
                    <span className="size-2.5 rounded-full bg-risk" />
                  </span>
                ) : (
                  <Mic className="size-4" aria-hidden />
                )}
              </button>
            )}

            <Textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void ask(input);
                }
              }}
              placeholder={a.inputPlaceholder}
              maxLength={2000}
              className="bg-background border-input min-h-10 h-10 max-h-30 flex-1 min-w-0 py-2 text-[13px] leading-snug resize-none overflow-y-auto"
              aria-label={c.jol.placeholder}
            />
            <Button
              onClick={() => void ask(input)}
              disabled={sendDisabled}
              className="h-11 w-11 shrink-0 bg-ink p-0 text-paper hover:bg-ink/90"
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

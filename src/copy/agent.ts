/**
 * Слова агентской консоли Жола — три языка, полный набор для каждого:
 * режимы, таймлайн инструментов, карточка подтверждения, голос, офлайн.
 * Отдельный модуль (как files.ts), чтобы агентский UI развивался
 * независимо от основного словаря — index.ts не трогаем (параллельные агенты).
 *
 * Шаблоны с подстановкой: «{n}» — число, «{shelf}» — полка в тенге.
 * Подставляет потребитель (в UI), копи — чистые строки.
 */
import type { ToolName } from "@/lib/agent/types";

export type AgentLocale = "ru" | "kz" | "en";

export interface AgentCopy {
  /* ── Шапка: режим и инструменты ── */
  modeReadonly: string;
  modeSupervised: string;
  modeHint: string;
  toolsBadge: string;
  toolsTitle: string;
  toolRead: string;
  toolWrite: string;
  clearChat: string;
  /** Короткий плейсхолдер поля ввода: длинный в две строки обрезался. */
  inputPlaceholder: string;
  clearDone: string;

  /* ── Таймлайн хода ── */
  eventThinking: string;
  eventAnswer: string;
  eventError: string;
  eventTool: string;
  eventPermission: string;
  eventGranted: string;
  eventDenied: string;
  eventExecuted: string;
  toolLabels: Record<ToolName, string>;

  /* ── Карточка подтверждения записи ── */
  cardApprove: string;
  cardDeny: string;
  cardDeciding: string;
  cardApplied: string;
  cardRejected: string;
  cardFailed: string;
  riskLow: string;
  riskMedium: string;
  riskHigh: string;
  patchToast: string;
  patchToastNoShelf: string;

  /* ── Голос ── */
  voiceAriaRecord: string;
  voiceAriaStop: string;
  voiceReading: string;
  voiceNoTranscript: string;
  voiceDenied: string;

  /* ── Вложения ── */
  attachLimit: string;

  /* ── Офлайн и лимиты ── */
  offlineMark: string;
  rateLimited: string;
}

const ru: AgentCopy = {
  modeReadonly: "Только чтение",
  modeSupervised: "С правами записи",
  modeHint: "Записи — только после вашего подтверждения",
  toolsBadge: "{n} инструментов · MCP",
  toolsTitle: "Инструменты Жола",
  toolRead: "чтение",
  toolWrite: "запись",
  clearChat: "Очистить разговор",
  inputPlaceholder: "Спросите Жола…",
  clearDone: "Разговор очищен",

  eventThinking: "Жол думает",
  eventAnswer: "Ответ",
  eventError: "Ошибка",
  eventTool: "Инструмент",
  eventPermission: "Жду вашего подтверждения",
  eventGranted: "Правка подтверждена",
  eventDenied: "Правка отклонена",
  eventExecuted: "Правка применена",
  toolLabels: {
    calculate_landed_cost: "Считаю полку",
    read_document: "Читаю документ",
    list_files: "Смотрю файлы",
    web_search: "Ищу в интернете",
    get_verified_facts: "Сверяюсь с фактами",
    search_hs_code: "Ищу ТН ВЭД",
    query_archive: "Смотрю архив обещаний",
    find_pool: "Ищу попутчиков",
    update_shipment: "Готовлю правку партии",
    opt_in_pool: "Готовлю вступление в пул",
    report_queue: "Готовлю сообщение об очереди",
  },

  cardApprove: "Подтвердить",
  cardDeny: "Отклонить",
  cardDeciding: "Применяю…",
  cardApplied: "Применено",
  cardRejected: "Отклонено",
  cardFailed: "Не применилось — попробуйте ещё раз",
  riskLow: "низкий риск",
  riskMedium: "средний риск",
  riskHigh: "высокий риск",
  patchToast: "Полка пересчитана: {shelf} ₸",
  patchToastNoShelf: "Правка применена",

  voiceAriaRecord: "Записать голосовое",
  voiceAriaStop: "Остановить запись",
  voiceReading: "Читаю голосовое…",
  voiceNoTranscript: "Голосовое не разобралось — файл прикреплён, напишите словами",
  voiceDenied: "Микрофон недоступен",

  attachLimit: "Не больше {n} файлов за один вопрос",

  offlineMark: "офлайн-ответ движка",
  rateLimited: "Слишком часто — подождите немного и спросите снова",
};

const kz: AgentCopy = {
  modeReadonly: "Тек оқу",
  modeSupervised: "Жазу құқығымен",
  modeHint: "Жазу — сіздің растауыңыздан кейін ғана",
  toolsBadge: "{n} құрал · MCP",
  toolsTitle: "Жол құралдары",
  toolRead: "оқу",
  toolWrite: "жазу",
  clearChat: "Сөйлесуді тазалау",
  inputPlaceholder: "Жолдан сұраңыз…",
  clearDone: "Сөйлесу тазаланды",

  eventThinking: "Жол ойланып тұр",
  eventAnswer: "Жауап",
  eventError: "Қате",
  eventTool: "Құрал",
  eventPermission: "Растауыңызды күтемін",
  eventGranted: "Өңдеу расталды",
  eventDenied: "Өңдеу қабылданбады",
  eventExecuted: "Өңдеу қолданылды",
  toolLabels: {
    calculate_landed_cost: "Полканы есептеп жатырмын",
    read_document: "Құжатты оқып жатырмын",
    list_files: "Файлдарды қарап жатырмын",
    web_search: "Интернеттен іздеп жатырмын",
    get_verified_facts: "Фактілермен салыстырып жатырмын",
    search_hs_code: "ТН ВЭД іздеп жатырмын",
    query_archive: "Уәделер мұрағатын қарап жатырмын",
    find_pool: "Серік іздеп жатырмын",
    update_shipment: "Партияны өңдеуге дайындалып жатырмын",
    opt_in_pool: "Пулға қосылуға дайындалып жатырмын",
    report_queue: "Кезек туралы хабарламаға дайындалып жатырмын",
  },

  cardApprove: "Растау",
  cardDeny: "Қабылдамау",
  cardDeciding: "Қолданып жатырмын…",
  cardApplied: "Қолданылды",
  cardRejected: "Қабылданбады",
  cardFailed: "Қолданылмады — тағы бір рет көріңіз",
  riskLow: "төменгі тәуекел",
  riskMedium: "орташа тәуекел",
  riskHigh: "жоғары тәуекел",
  patchToast: "Полка қайта есептелді: {shelf} ₸",
  patchToastNoShelf: "Өңдеу қолданылды",

  voiceAriaRecord: "Дауыстық жазба жазу",
  voiceAriaStop: "Жазбаны тоқтату",
  voiceReading: "Дауысты оқып жатырмын…",
  voiceNoTranscript: "Дауыс ажыратылмады — файл тіркелді, жазып жіберіңіз",
  voiceDenied: "Микрофон қолжетімсіз",

  attachLimit: "Бір сұраққа {n} файлдан аспайды",

  offlineMark: "движоктің офлайн жауабы",
  rateLimited: "Тым жиі — аз күтіңіз де қайта сұраңыз",
};

const en: AgentCopy = {
  modeReadonly: "Read-only",
  modeSupervised: "With write access",
  modeHint: "Writes only after your approval",
  toolsBadge: "{n} tools · MCP",
  toolsTitle: "Zhol's tools",
  toolRead: "read",
  toolWrite: "write",
  clearChat: "Clear conversation",
  inputPlaceholder: "Ask Zhol…",
  clearDone: "Conversation cleared",

  eventThinking: "Zhol is thinking",
  eventAnswer: "Answer",
  eventError: "Error",
  eventTool: "Tool",
  eventPermission: "Awaiting your approval",
  eventGranted: "Change approved",
  eventDenied: "Change rejected",
  eventExecuted: "Change applied",
  toolLabels: {
    calculate_landed_cost: "Calculating the shelf",
    read_document: "Reading the document",
    list_files: "Listing files",
    web_search: "Searching the web",
    get_verified_facts: "Checking verified facts",
    search_hs_code: "Looking up the HS code",
    query_archive: "Searching the promise archive",
    find_pool: "Looking for pool mates",
    update_shipment: "Preparing a shipment edit",
    opt_in_pool: "Preparing pool opt-in",
    report_queue: "Preparing a queue report",
  },

  cardApprove: "Approve",
  cardDeny: "Reject",
  cardDeciding: "Applying…",
  cardApplied: "Applied",
  cardRejected: "Rejected",
  cardFailed: "Could not apply — try again",
  riskLow: "low risk",
  riskMedium: "medium risk",
  riskHigh: "high risk",
  patchToast: "Shelf recalculated: {shelf} ₸",
  patchToastNoShelf: "Change applied",

  voiceAriaRecord: "Record a voice note",
  voiceAriaStop: "Stop recording",
  voiceReading: "Transcribing your voice…",
  voiceNoTranscript: "Could not transcribe — the file is attached, please type it",
  voiceDenied: "Microphone unavailable",

  attachLimit: "No more than {n} files per question",

  offlineMark: "offline engine answer",
  rateLimited: "Too many requests — wait a moment and ask again",
};

const MAP: Record<AgentLocale, AgentCopy> = { ru, kz, en };

export function getAgentCopy(locale: AgentLocale): AgentCopy {
  return MAP[locale] ?? ru;
}

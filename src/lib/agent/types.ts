/**
 * Контракт агента Жол: инструменты, события, подтверждения, сессии.
 * Единый источник правды для /api/agent/*, /api/mcp и UI чата.
 *
 * Архитектура «supervised agent»: агент может ЗВАТЬ инструменты чтения
 * сам (до 6 за ход), но каждое действие записи останавливает цикл
 * и ждёт явного «да» человека. Правка без подтверждения невозможна
 * архитектурно — не политикой, а конструкцией.
 */
import type { Shipment } from "@/engine/types";

export type AgentMode = "readonly" | "supervised";

export type ToolName =
  // --- чтение (исполняются сразу) ---
  | "calculate_landed_cost" // прогнать движок по аргументам
  | "read_document" // вопрос к загруженному файлу
  | "list_files" // что загружено
  | "web_search" // поиск в интернете (SDK web_search)
  | "get_verified_facts" // проверенные факты с источниками
  | "search_hs_code" // подобрать ТН ВЭД по описанию товара
  | "query_archive" // замороженные обещания
  | "find_pool" // попутчики по маршруту
  // --- запись (требуют подтверждения) ---
  | "update_shipment" // правка полей партии на Столе (патч применяет клиент)
  | "opt_in_pool" // вступить в пул
  | "report_queue" // сообщить очередь на посту;

export interface ToolManifestEntry {
  name: ToolName;
  descriptionRu: string;
  readOnly: boolean;
  /** JSON Schema (draft-07, упрощённый) аргументов — для модели, MCP и UI. */
  inputSchema: Record<string, unknown>;
}

/** Событие жизненного цикла хода — таймлайн в UI («что сделал Жол»). */
export interface AgentEvent {
  type:
    | "turn_start"
    | "tool_start" // агент вызвал инструмент чтения
    | "tool_result" // инструмент ответил
    | "permission_request" // инструмент записи ждёт подтверждения
    | "permission_granted" // человек подтвердил
    | "permission_denied" // человек отклонил
    | "write_executed" // правка применена
    | "reply" // финальный текст
    | "error";
  toolName?: ToolName;
  /** Короткая подпись для таймлайна, RU. */
  label?: string;
  /** Произвольные данные (результат инструмента, diff и т.п.). */
  data?: unknown;
  at: string; // ISO
}

/** Одна строка diff для карточки подтверждения. */
export interface ActionDiffLine {
  field: string; // ключ поля
  labelRu: string; // человеческое имя поля
  from: string; // строковое «до»
  to: string; // строковое «после»
}

export type RiskLevel = "low" | "medium" | "high";

/** Отложенное действие записи — карточка в чате. */
export interface PendingActionDTO {
  id: string;
  toolName: ToolName;
  titleRu: string;
  descriptionRu: string;
  riskLevel: RiskLevel;
  diff: ActionDiffLine[];
  /** Числа «до → после», если применимо (полка, вердикт). */
  headlineRu?: string;
  createdAt: string;
}

/** Патч, который клиент применяет к стору после approve (update_shipment). */
export interface ShipmentPatchResult {
  patch: Partial<Shipment>;
  /** Пересчитанная полка победителя после патча, ₸/ед (считает сервер движком). */
  shelfAfterKzt?: number;
  verdictAfter?: string;
}

/** Запрос хода чата. */
export interface AgentChatRequest {
  sessionId: string;
  message: string;
  mode: AgentMode;
  /** Текущая партия со Стола — свежий контекст для каждого хода. */
  shipment?: Shipment;
  /** Что-если-переопределения клиента (fx, фрахт и т.д.), если заданы. */
  whatIf?: Record<string, number | null>;
  /** id файлов из /api/files — вложения хода. */
  attachmentIds?: string[];
  locale?: "ru" | "kz" | "en";
  /** Ответ на отложенное действие: продолжить после approve/deny. */
  actionResponse?: { actionId: string; approved: boolean };
}

/** Ответ хода чата. */
export interface AgentChatResponse {
  ok: boolean;
  sessionId: string;
  /** Финальный текст ассистента (может отсутствовать при pendingAction). */
  reply?: string;
  /** messageId финального сообщения — для TTS. */
  messageId?: string;
  /** Таймлайн хода: что Жол делал по шагам. */
  events: AgentEvent[];
  /** Если Жол просит правку — карточка подтверждения. */
  pendingAction?: PendingActionDTO;
  /** Подсказки следующего вопроса (0–3 шт). */
  suggestions?: string[];
  error?: string;
}

/** Ответ approve/deny. */
export interface ActionDecisionResponse {
  ok: boolean;
  status: "approved" | "denied";
  executed: boolean;
  /** Для update_shipment — патч для клиента и числа «после». */
  patchResult?: ShipmentPatchResult;
  /** Продолжение реплики агента после решения. */
  reply?: string;
  events: AgentEvent[];
  error?: string;
}

/** Модель протокола ReAct: модель отвечает СТРОГО одним JSON-объектом. */
export interface ReActDecision {
  action: "reply" | "tool";
  text?: string; // для reply
  tool?: ToolName; // для tool
  args?: Record<string, unknown>;
}

export const MAX_TOOL_CALLS_PER_TURN = 6;
export const MAX_HISTORY_MESSAGES = 24;
export const MAX_ATTACHMENT_CHARS = 6000;

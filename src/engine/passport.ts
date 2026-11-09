/**
 * Паспорт груза: хеш-цепочка событий вместо «обещания, которое можно
 * тихо поправить в базе».
 *
 * Каждое событие: prevHash + seq + тип + канонический JSON + время → SHA-256.
 * Событие N нельзя отредактировать, не сломав все последующие: любое
 * изменение payload меняет его hash, а он вшит в следующее событие.
 * Голова цепочки подписывается HMAC на сервере (ключ не покидает сервер).
 *
 * Что это доказывает, а что нет: цепочка доказывает ЦЕЛОСТНОСТЬ записи
 * (ничего не переписано задним числом), но не истинность фактов. Время —
 * по часам сервера. Обе оговорки честно показываем в интерфейсе.
 *
 * Движок — чистые функции: хеш внедряется извне (node:crypto на сервере,
 * любой SHA-256 в тестах). Реакта и сети здесь нет.
 */

export type PassportEventType =
  | "PROMISE_FROZEN"
  | "DOCS_CONFIRMED"
  | "WEIGHT_DECLARED"
  | "PHOTO_HASHED"
  | "AUTOPSY_DONE"
  | "NOTE";

export const PASSPORT_EVENT_LABELS_RU: Record<PassportEventType, string> = {
  PROMISE_FROZEN: "Обещание заморожено",
  DOCS_CONFIRMED: "Документы подтверждены",
  WEIGHT_DECLARED: "Вес по накладной задекларирован",
  PHOTO_HASHED: "Фото погрузки хешировано",
  AUTOPSY_DONE: "Вскрытие счёта проведено",
  NOTE: "Заметка",
};

export interface PassportEvent {
  seq: number;
  type: PassportEventType;
  /** Канонический JSON полезной нагрузки (ключи отсортированы). */
  payload: string;
  prevHash: string;
  hash: string;
  createdAtIso: string;
}

/** Генезис-хеш цепочки: пусто. */
export const GENESIS_HASH = "";

/** Канонический JSON: ключи отсортированы рекурсивно, без пробелов.
 *  Один и тот же объект → одна и та же строка в любом порядке ключей. */
export function canonicalJson(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object") {
      const entries = Object.entries(v as Record<string, unknown>)
        .filter(([, val]) => val !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const out: Record<string, unknown> = {};
      for (const [k, val] of entries) out[k] = walk(val);
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

/** Строка для хеширования: prevHash | seq | type | payload | createdAt. */
export function eventHashInput(e: {
  seq: number;
  type: string;
  payload: string;
  prevHash: string;
  createdAtIso: string;
}): string {
  return [e.prevHash, e.seq, e.type, e.payload, e.createdAtIso].join("|");
}

/** Хеш одного события. sha256 — внедрённая функция (сервер: node:crypto). */
export function computeEventHash(
  e: { seq: number; type: string; payload: string; prevHash: string; createdAtIso: string },
  sha256: (s: string) => string,
): string {
  return sha256(eventHashInput(e));
}

/** Следующее событие цепочки: seq = длина + 1, prevHash = голова. */
export function nextEvent(
  events: Array<{ seq: number; hash: string }>,
  type: PassportEventType,
  payloadValue: unknown,
  createdAtIso: string,
  sha256: (s: string) => string,
): PassportEvent {
  const seq = events.length + 1;
  const prevHash = events.length > 0 ? events[events.length - 1].hash : GENESIS_HASH;
  const payload = canonicalJson(payloadValue);
  const base = { seq, type, payload, prevHash, createdAtIso };
  return { ...base, hash: computeEventHash(base, sha256) };
}

export interface ChainVerification {
  intact: boolean;
  /** Первое сломанное событие (seq) — null, если цепочка цела. */
  firstBreakSeq: number | null;
  /** Что именно сломалось — для красного бейджа. */
  breakReasonRu: string | null;
  headHash: string | null;
  length: number;
}

/**
 * Проверка цепочки: каждое событие хешируется заново, prevHash сшивается
 * с предыдущим, seq идут без дыр. Любая правка задним числом ломает
 * ВСЁ, что после неё — это и есть тампер-эйвденс.
 */
export function verifyChain(
  events: Array<{
    seq: number;
    type: string;
    payload: string;
    prevHash: string;
    hash: string;
    createdAtIso: string;
  }>,
  sha256: (s: string) => string,
): ChainVerification {
  if (events.length === 0) {
    return { intact: true, firstBreakSeq: null, breakReasonRu: null, headHash: null, length: 0 };
  }
  let prev = GENESIS_HASH;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.seq !== i + 1) {
      return {
        intact: false,
        firstBreakSeq: e.seq,
        breakReasonRu: `Нарушена нумерация: ожидали событие ${i + 1}, нашли ${e.seq}.`,
        headHash: events[events.length - 1].hash,
        length: events.length,
      };
    }
    if (e.prevHash !== prev) {
      return {
        intact: false,
        firstBreakSeq: e.seq,
        breakReasonRu: `Событие ${e.seq} не сшито с предыдущим: ссылка на цепь не совпадает.`,
        headHash: events[events.length - 1].hash,
        length: events.length,
      };
    }
    const recomputed = computeEventHash(e, sha256);
    if (recomputed !== e.hash) {
      return {
        intact: false,
        firstBreakSeq: e.seq,
        breakReasonRu: `Хеш события ${e.seq} не сходится: запись отредактирована после добавления.`,
        headHash: events[events.length - 1].hash,
        length: events.length,
      };
    }
    prev = e.hash;
  }
  return {
    intact: true,
    firstBreakSeq: null,
    breakReasonRu: null,
    headHash: events[events.length - 1].hash,
    length: events.length,
  };
}

/** Экспорт для оффлайн-проверки: JSON с инструкцией. */
export function passportExport(
  promisePublicId: string,
  events: PassportEvent[],
  headSignature: string | null,
): string {
  return JSON.stringify(
    {
      joldaPassport: "1.0",
      promisePublicId,
      headHash: events.length > 0 ? events[events.length - 1].hash : null,
      headSignature,
      note: "Проверка оффлайн: хеш события N = SHA-256(prevHash|seq|type|payload|createdAtIso). Цепочка цела, если каждый хеш сходится и сшит с предыдущим. Целостность ≠ истинность: цепочка доказывает, что запись не переписали, а не что факт был именно таким.",
      events,
    },
    null,
    2,
  );
}

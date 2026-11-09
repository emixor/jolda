/**
 * Паспорт груза — серверная обвязка хеш-цепочки.
 *
 * Движок (engine/passport.ts) — чистые функции; SHA-256 внедряется здесь,
 * через node:crypto. Этот файл — единственное место, где цепочка касается
 * БД и серверного секрета:
 *  - appendEvent: seq = длина+1, prevHash = голова, createdAt = НАСТОЯЩЕЕ
 *    время сервера (никаких демо-дат), запись через prisma;
 *  - гонка на seq закрывается одним ретраем (unique [promisePublicId, seq]);
 *  - голова цепочки подписывается HMAC (ключ не покидает сервер).
 *
 * Паспорт — слой доказательств, а не справочник: id обещания может не
 * существовать в PromiseRecord (curl-тесты и демо подделки работают с
 * любым идентификатором).
 */
import { createHash, createHmac } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  nextEvent,
  verifyChain,
  type ChainVerification,
  type PassportEvent,
  type PassportEventType,
} from "@/engine/passport";

/** Секрет демо-стенда; в проде подменяется env-переменной. */
const PASSPORT_SECRET = process.env.JOLDA_PASSPORT_SECRET ?? "jolda-demo-secret-hackathon";

/** SHA-256 hex — та же функция уходит в чистый движок как внедрённая. */
export function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

/** HMAC-SHA256 головы цепочки: подпись, проверяемая только на сервере. */
export function hmacHead(headHash: string): string {
  return createHmac("sha256", PASSPORT_SECRET).update(headHash).digest("hex");
}

type LedgerRow = {
  seq: number;
  type: string;
  payload: string;
  prevHash: string;
  hash: string;
  createdAt: Date;
};

function rowToEvent(row: LedgerRow): PassportEvent {
  return {
    seq: row.seq,
    type: row.type as PassportEventType,
    payload: row.payload,
    prevHash: row.prevHash,
    hash: row.hash,
    createdAtIso: row.createdAt.toISOString(),
  };
}

/**
 * Добавить событие в цепочку обещания. createdAt — реальное «сейчас».
 * Один ретрай при гонке на unique(promisePublicId, seq): конкурент успел
 * записать тот же seq — пересчитываем голову и пробуем ещё раз.
 */
export async function appendEvent(
  promisePublicId: string,
  type: PassportEventType,
  payload: unknown,
): Promise<PassportEvent> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const rows = await db.ledgerEvent.findMany({
      where: { promisePublicId },
      orderBy: { seq: "asc" },
    });
    const events = rows.map(rowToEvent);
    const event = nextEvent(events, type, payload, new Date().toISOString(), sha256);
    try {
      await db.ledgerEvent.create({
        data: {
          promisePublicId,
          seq: event.seq,
          type: event.type,
          payload: event.payload,
          prevHash: event.prevHash,
          hash: event.hash,
          createdAt: new Date(event.createdAtIso),
        },
      });
      return event;
    } catch (e) {
      const isSeqRace =
        e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
      if (isSeqRace && attempt === 0) {
        lastError = e;
        continue;
      }
      throw e;
    }
  }
  throw lastError ?? new Error("appendEvent: unreachable");
}

export interface PassportChainView {
  events: PassportEvent[];
  verification: ChainVerification;
  /** HMAC головы — только когда цепочка цела и непуста. */
  headSignature: string | null;
}

/** Цепочка обещания: события по seq asc + проверка + подпись головы. */
export async function getChain(promisePublicId: string): Promise<PassportChainView> {
  const rows = await db.ledgerEvent.findMany({
    where: { promisePublicId },
    orderBy: { seq: "asc" },
  });
  const events = rows.map(rowToEvent);
  const verification = verifyChain(events, sha256);
  const headSignature =
    verification.intact && verification.headHash ? hmacHead(verification.headHash) : null;
  return { events, verification, headSignature };
}

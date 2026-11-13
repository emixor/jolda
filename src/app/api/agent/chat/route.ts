import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { continueAfterDecision, runAgentTurn } from "@/lib/agent/loop";
import type { Shipment } from "@/engine/types";
import type { AgentChatResponse, ShipmentPatchResult } from "@/lib/agent/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/agent/chat — один ход Жола.
 *
 * Контракт: sessionId 8–64 [a-zA-Z0-9-_], сообщение ≤2000 символов,
 * режим readonly|supervised. Вложения проверяются по БД (битые тихо
 * роняются, максимум 5). actionResponse продолжает ход после решения
 * по карточке подтверждения. Никогда не 5xx: любой сбой — ok:false
 * с русским пояснением.
 */

const sessionIdRe = /^[a-zA-Z0-9-_]{8,64}$/;

const shipmentSchema = z.object({
  storyId: z.string().max(60).nullish(),
  description: z.string().max(500),
  origin: z.enum(["CN", "UZ"]),
  catalogRowId: z.string().max(40),
  pieces: z.number().finite().min(1).max(1_000_000),
  chargeableKg: z.number().finite().min(0.1).max(100_000),
  volumeM3: z.number().finite().min(0).max(10_000).nullish(),
  goodsValue: z.number().finite().min(0.01).max(1_000_000_000),
  currency: z.enum(["KZT", "USD", "EUR", "CNY", "UZS"]),
  unitPrice: z.number().finite().min(0).nullish(),
  incoterm: z.enum(["EXW", "FCA", "DAP"]),
  dapPlace: z.string().max(120).nullish(),
  originCertState: z.enum(["none", "promised", "verified"]),
  insuranceOn: z.boolean(),
  bazaarCeiling: z.number().finite().min(0).max(100_000_000).nullable(),
  targetMarginPct: z.number().finite().min(0).max(500),
  lastMileOverrideUsd: z.number().finite().min(0).nullish(),
  uzPostId: z
    .enum(["konysbayeva", "kaplanbek", "zhibekzholy", "khorgos", "dostyk"])
    .nullish(),
});

const bodySchema = z.object({
  sessionId: z.string().regex(sessionIdRe),
  message: z.string().max(2000),
  mode: z.enum(["readonly", "supervised"]),
  shipment: shipmentSchema.nullish(),
  whatIf: z.record(z.string().max(40), z.union([z.number().finite(), z.null()])).optional(),
  attachmentIds: z.array(z.string().max(64)).max(10).optional(),
  locale: z.enum(["ru", "kz", "en"]).optional(),
  actionResponse: z
    .object({
      actionId: z.string().min(1).max(64),
      approved: z.boolean(),
    })
    .optional(),
});

/** Rate-limit-lite: не больше 20 POST в минуту с одного IP. */
const postHits = new Map<string, number[]>();
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (postHits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  hits.push(now);
  postHits.set(ip, hits);
  if (postHits.size > 200) {
    for (const [key, list] of postHits) {
      if (list.every((t) => now - t >= RATE_WINDOW_MS)) postHits.delete(key);
    }
  }
  return hits.length > RATE_LIMIT;
}

function clientIp(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

export async function POST(req: NextRequest) {
  let sessionId = "";
  try {
    if (rateLimited(clientIp(req))) {
      return NextResponse.json(
        { ok: false, sessionId: "", events: [], error: "слишком много запросов — подожди минуту" },
        { status: 429 },
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { ok: false, sessionId: "", events: [], error: "тело запроса — не JSON" },
        { status: 400 },
      );
    }

    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          sessionId: "",
          events: [],
          error:
            "проверь поля: sessionId 8–64 символа (латиница, цифры, -_), сообщение до 2000 символов, режим readonly|supervised",
          issues: parsed.error.issues.slice(0, 4),
        },
        { status: 400 },
      );
    }
    const p = parsed.data;
    sessionId = p.sessionId;

    // Пустое сообщение допустимо только как сопроводительное к решению.
    if (!p.actionResponse && !p.message.trim()) {
      return NextResponse.json(
        { ok: false, sessionId, events: [], error: "пустое сообщение" },
        { status: 400 },
      );
    }

    // Вложения: существующие — в контекст, битые — тихо вон, максимум 5.
    type ChatAttachment = NonNullable<Parameters<typeof runAgentTurn>[0]["attachments"]>[number];
    const attachments: ChatAttachment[] = [];
    if (p.attachmentIds?.length) {
      for (const id of [...new Set(p.attachmentIds)].slice(0, 5)) {
        const row = await db.uploadFile.findUnique({ where: { id } });
        if (row) {
          attachments.push({
            id: row.id,
            filename: row.filename,
            category: row.category,
            summaryRu: row.summaryRu,
            extractedText: row.extractedText,
          });
        }
      }
    }

    // Путь решения: продолжаем ход после approve/deny по карточке.
    if (p.actionResponse) {
      const action = await db.agentAction.findUnique({
        where: { id: p.actionResponse.actionId },
      });
      if (!action || action.sessionId !== p.sessionId) {
        return NextResponse.json(
          { ok: false, sessionId, events: [], error: "действие не найдено" },
          { status: 404 },
        );
      }
      if (action.status !== "pending") {
        return NextResponse.json(
          { ok: false, sessionId, events: [], error: "по этому действию уже есть решение" },
          { status: 409 },
        );
      }
      const decision = await continueAfterDecision(action, p.actionResponse.approved);
      const res: AgentChatResponse & { patchResult?: ShipmentPatchResult } = {
        ok: decision.ok,
        sessionId: p.sessionId,
        ...(decision.reply ? { reply: decision.reply } : {}),
        ...(decision.messageId ? { messageId: decision.messageId } : {}),
        events: decision.events,
        ...(decision.patchResult ? { patchResult: decision.patchResult } : {}),
        suggestions: decision.executed
          ? ["Что дальше?", "Покажи новую полку", "Заморозь обещание"]
          : ["Собери правку иначе", "Покажи полку ещё раз", "Что если изменить маржу?"],
        ...(decision.error ? { error: decision.error } : {}),
      };
      return NextResponse.json(res);
    }

    // Обычный ход: контекст Стола + вложения + что-если.
    const turn = await runAgentTurn({
      sessionId: p.sessionId,
      message: p.message,
      mode: p.mode,
      ...(p.shipment ? { shipment: p.shipment as Shipment } : {}),
      ...(p.whatIf ? { whatIf: p.whatIf } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
    });
    return NextResponse.json(turn);
  } catch (e) {
    console.error("agent chat failed", e);
    return NextResponse.json(
      { ok: false, sessionId, events: [], error: "Жол споткнулся — повтори вопрос" },
      { status: 200 },
    );
  }
}

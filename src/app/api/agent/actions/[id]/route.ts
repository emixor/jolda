import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { continueAfterDecision } from "@/lib/agent/loop";

export const dynamic = "force-dynamic";

/**
 * POST /api/agent/actions/[id] — решение человека по карточке подтверждения.
 * 404 — действия нет; 409 — не pending или чужая сессия. Дальше — исполнение
 * (только при approved) и короткая реплика-подтверждение. Никогда не 5xx.
 */

const decisionSchema = z.object({
  approved: z.boolean(),
  sessionId: z.string().min(8).max(64),
});

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { ok: false, status: "denied", executed: false, events: [], error: "тело запроса — не JSON" },
        { status: 400 },
      );
    }

    const parsed = decisionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          status: "denied",
          executed: false,
          events: [],
          error: "нужны approved (boolean) и sessionId",
        },
        { status: 400 },
      );
    }

    const action = await db.agentAction.findUnique({ where: { id } });
    if (!action) {
      return NextResponse.json(
        { ok: false, status: "denied", executed: false, events: [], error: "действие не найдено" },
        { status: 404 },
      );
    }
    if (action.sessionId !== parsed.data.sessionId) {
      return NextResponse.json(
        {
          ok: false,
          status: "denied",
          executed: false,
          events: [],
          error: "действие из другой сессии",
        },
        { status: 409 },
      );
    }
    if (action.status !== "pending") {
      return NextResponse.json(
        {
          ok: false,
          status: "denied",
          executed: false,
          events: [],
          error: "по этому действию уже есть решение",
        },
        { status: 409 },
      );
    }

    const decision = await continueAfterDecision(action, parsed.data.approved);
    return NextResponse.json(decision);
  } catch (e) {
    console.error("agent decision failed", e);
    return NextResponse.json(
      {
        ok: false,
        status: "denied",
        executed: false,
        events: [],
        error: "не получилось применить решение — попробуй ещё раз",
      },
      { status: 200 },
    );
  }
}

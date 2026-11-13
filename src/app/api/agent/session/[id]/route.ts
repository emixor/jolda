import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/agent/session/[id] — история сессии (новые снизу, до 200 штук),
 * включая вызовы инструментов. DELETE — стереть сессию целиком
 * (сообщения + отложенные действия). Никогда не 5xx.
 */

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const sessionId = id.slice(0, 64);
    const rows = await db.agentMessage.findMany({
      where: { sessionId },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    rows.reverse(); // новые последние — хронология для чата
    return NextResponse.json({
      ok: true,
      sessionId,
      messages: rows.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        ...(m.toolName ? { toolName: m.toolName } : {}),
        createdAt: m.createdAt.toISOString(),
      })),
    });
  } catch (e) {
    console.error("agent session GET failed", e);
    return NextResponse.json(
      { ok: false, sessionId: "", messages: [], error: "не удалось прочитать сессию" },
      { status: 200 },
    );
  }
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const sessionId = id.slice(0, 64);
    await db.agentMessage.deleteMany({ where: { sessionId } });
    await db.agentAction.deleteMany({ where: { sessionId } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("agent session DELETE failed", e);
    return NextResponse.json({ ok: false, error: "не удалось удалить сессию" }, { status: 200 });
  }
}

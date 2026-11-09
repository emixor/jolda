import { NextRequest, NextResponse } from "next/server";
import { getChain } from "@/lib/passport-server";

export const dynamic = "force-dynamic";

/**
 * GET /api/passport/[id] — цепочка событий обещания для публичной проверки.
 * Публичная семантика верификации: без авторизации — любой, кому переслали
 * паспорт, может пересчитать хеши сам. В ответе только события, вердикт
 * цепочки и подпись головы. Никакой экономики обещания.
 */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  try {
    const chain = await getChain(id);
    if (chain.events.length === 0) {
      return NextResponse.json(
        { ok: false, error: "no events for this promise" },
        { status: 404 },
      );
    }
    return NextResponse.json({
      ok: true,
      events: chain.events,
      verification: chain.verification,
      headSignature: chain.headSignature,
    });
  } catch (e) {
    console.error("passport GET failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

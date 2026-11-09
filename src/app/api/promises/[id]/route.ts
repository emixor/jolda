import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** GET /api/promises/[id] — расшаренное обещание (клиентское лицо). */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  try {
    const row = await db.promiseRecord.findUnique({ where: { publicId: id } });
    if (!row) {
      return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true, promise: JSON.parse(row.payload) });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

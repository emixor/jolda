import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { appendEvent } from "@/lib/passport-server";

export const dynamic = "force-dynamic";

const autopsySchema = z.object({
  promisePublicId: z.string().regex(/^J-[A-HJ-NP-Z2-9]{6}$/),
  flagCodes: z.array(z.enum([
    "PHANTOM_LINE",
    "TERMINAL_ABOVE_PROMISED",
    "WEIGHT_ABOVE_PROMISED",
    "DUTY_RECOMPUTE_MISMATCH",
    "VAT_RECOMPUTE_MISMATCH",
    "TOTAL_NOT_SUM_OF_LINES",
  ])).max(20),
  netShiftedKzt: z.number().finite().min(-1_000_000_000).max(1_000_000_000),
  dutyGapKzt: z.number().finite().min(-1_000_000_000).max(1_000_000_000),
});

/** POST /api/autopsies — записать запуск вскрытия (аудит-трейл, DEMO). */
export async function POST(req: NextRequest) {
  try {
    const parsed = autopsySchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "bad payload" }, { status: 400 });
    }
    const a = parsed.data;
    const row = await db.autopsyRecord.create({
      data: {
        promisePublicId: a.promisePublicId,
        flagCodes: JSON.stringify(a.flagCodes),
        netShiftedKzt: Math.round(a.netShiftedKzt),
        dutyGapKzt: Math.round(a.dutyGapKzt),
      },
    });

    // Паспорт груза: вскрытие — событие цепочки. Провал паспорта не должен
    // ломать запись вскрытия — try/catch обязателен.
    try {
      await appendEvent(a.promisePublicId, "AUTOPSY_DONE", {
        promisePublicId: a.promisePublicId,
        flagCodes: a.flagCodes,
        netShiftedKzt: Math.round(a.netShiftedKzt),
        dutyGapKzt: Math.round(a.dutyGapKzt),
      });
    } catch (pe) {
      console.error("passport AUTOPSY_DONE append failed", pe);
    }

    return NextResponse.json({ ok: true, id: row.id });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

/** GET /api/autopsies — сводка: сколько вскрытий и на сколько подвинули. Без payload-данных. */
export async function GET() {
  try {
    const rows = await db.autopsyRecord.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return NextResponse.json({
      ok: true,
      count: rows.length,
      autopsies: rows.map((r) => ({
        promisePublicId: r.promisePublicId,
        flagCodes: JSON.parse(r.flagCodes) as string[],
        netShiftedKzt: r.netShiftedKzt,
        dutyGapKzt: r.dutyGapKzt,
        createdAtIso: r.createdAt.toISOString(),
      })),
    });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

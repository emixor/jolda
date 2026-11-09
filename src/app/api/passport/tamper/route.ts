import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * POST /api/passport/tamper — ДЕМО-ONLY.
 *
 * Симулирует злодея с прямым доступом к базе: правит payload СУЩЕСТВУЮЩЕГО
 * события «задним числом», в обход API. Хеш при этом не пересчитывается —
 * именно так цепочка и ловит правку: запись перестаёт сходиться со своим
 * SHA-256. В реальном проде такого эндпоинта, разумеется, нет.
 *
 * Цель: среднее событие (предпочтительно seq 2; при единственном событии —
 * seq 1), чтобы поломка «рассыпалась» по всем последующим событиям.
 */

const tamperSchema = z.object({
  promisePublicId: z.string().min(1).max(24),
});

export async function POST(req: NextRequest) {
  try {
    const parsed = tamperSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "bad payload" },
        { status: 400 },
      );
    }
    const { promisePublicId } = parsed.data;

    const rows = await db.ledgerEvent.findMany({
      where: { promisePublicId },
      orderBy: { seq: "asc" },
    });
    if (rows.length === 0) {
      return NextResponse.json(
        { ok: false, error: "no events for this promise" },
        { status: 404 },
      );
    }

    // Средняя запись: seq 2 если есть, иначе — середина цепочки.
    const target =
      rows.find((r) => r.seq === 2) ??
      (rows.length === 1
        ? rows[0]
        : rows[Math.floor((rows.length - 1) / 2)]);

    // «Правка задним числом»: payload меняется, hash остаётся старым →
    // verifyChain покажет «Хеш события N не сходится».
    const mutatedPayload = target.payload + " (правка задним числом)";
    await db.ledgerEvent.update({
      where: { id: target.id },
      data: { payload: mutatedPayload },
    });

    return NextResponse.json({ ok: true, tamperedSeq: target.seq, demo: true });
  } catch (e) {
    console.error("passport tamper POST failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { promiseClientView, promiseClientText } from "@/engine/promise";
import type { PromiseRecord } from "@/engine/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/promises/[id] — расшаренное обещание. Клиентское лицо:
 * БЕЛЫЙ СПИСОК полей — без себестоимости, маржи, курсов, данных поставщика
 * и маршрута. Покупатель по ссылке видит ровно то же, что в тексте WhatsApp.
 */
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
    let record: PromiseRecord;
    try {
      record = JSON.parse(row.payload) as PromiseRecord;
    } catch {
      return NextResponse.json({ ok: false }, { status: 500 });
    }
    const view = promiseClientView(record, record.catalogRow.nameRu);
    const text = promiseClientText(record, record.catalogRow.nameRu);
    return NextResponse.json({ ok: true, promise: view, text });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

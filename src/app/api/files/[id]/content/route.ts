import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { readFile } from "@/lib/files/store";

export const dynamic = "force-dynamic";

/**
 * GET /api/files/[id]/content — сырые байты для inline-просмотра:
 * фото этикетки, голосовое, видео погрузки открываются прямо в карточке.
 *
 * storedName берётся ТОЛЬКО из БД — из URL его достать нельзя в принципе,
 * поэтому обход каталога загрузок через id исключён конструкцией. Кэш
 * приватный на час: байты неизменны, но чужому браузеру их видеть незачем.
 */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  try {
    const row = await db.uploadFile.findUnique({ where: { id } });
    if (!row) {
      return NextResponse.json({ ok: false, error: "Файл не найден" }, { status: 404 });
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(row.storedName);
    } catch {
      // Строка есть, байтов нет (почистили каталог) — честный 404.
      return NextResponse.json({ ok: false, error: "Файл не найден на диске" }, { status: 404 });
    }
    // Имя в заголовке — только ASCII: sanitize его уже гарантирует,
    // но на случай чужих строк в БД подстраховываемся.
    const safeName = row.filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": row.mimeType || "application/octet-stream",
        "Content-Disposition": `inline; filename="${safeName}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (e) {
    console.error("files content failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

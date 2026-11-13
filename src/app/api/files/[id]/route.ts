import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { deleteFile } from "@/lib/files/store";
import { toDetailDTO } from "@/lib/files/dto";

export const dynamic = "force-dynamic";

/**
 * GET /api/files/[id] — карточка файла с полным извлечённым текстом:
 * агент Жол читает счёт именно отсюда.
 * DELETE /api/files/[id] — убрать и строку, и байты. Идемпотентен к диску
 * (файла может уже не быть), но не к строке: неизвестный id — 404.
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
    return NextResponse.json({ ok: true, file: toDetailDTO(row) });
  } catch (e) {
    console.error("files detail failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  try {
    const row = await db.uploadFile.findUnique({ where: { id } });
    if (!row) {
      return NextResponse.json({ ok: false, error: "Файл не найден" }, { status: 404 });
    }
    // Байты могли уже убрать руками — для DELETE это не ошибка.
    try {
      await deleteFile(row.storedName);
    } catch (e) {
      console.error("files disk delete failed", e);
    }
    await db.uploadFile.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("files delete failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

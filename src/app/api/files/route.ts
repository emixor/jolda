import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toDTO } from "@/lib/files/dto";

export const dynamic = "force-dynamic";

/**
 * GET /api/files — список файлов конвейера, новые сверху.
 * 100 последних: лента карточек, а не архив — тяжёлый extractedText сюда
 * не едет, он только в /api/files/[id].
 */
export async function GET() {
  try {
    const rows = await db.uploadFile.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return NextResponse.json({ ok: true, files: rows.map(toDTO) });
  } catch (e) {
    console.error("files list failed", e);
    // Пустой список вместо 5xx: лента не должна падать целиком.
    return NextResponse.json({ ok: false, files: [] }, { status: 200 });
  }
}

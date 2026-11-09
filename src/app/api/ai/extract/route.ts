import { NextRequest, NextResponse } from "next/server";
import { chat, extractJson } from "@/ai/server";
import { sanitizeExtract } from "@/engine/sanitize";
import { CATALOG } from "@/engine/data";

export const dynamic = "force-dynamic";

/**
 * POST /api/ai/extract — модель ЧИТАЕТ сообщение поставщика и заполняет
 * поля. Ставки, курсы и коды вне каталога выбрасываются санитайзером.
 * Ошибка модели = пустой ответ = клиент использует локальный парсер.
 */
export async function POST(req: NextRequest) {
  try {
    const { text } = await req.json();
    if (typeof text !== "string" || text.length < 3 || text.length > 8000) {
      return NextResponse.json({ ok: false, draft: {} }, { status: 400 });
    }

    const catalogList = CATALOG.map(
      (r) => `${r.id}: ${r.nameRu} (${r.tnved})`,
    ).join("\n");

    const raw = await chat([
      {
        role: "system",
        content:
          "Ты извлекатель данных из сообщений поставщиков для казахстанского импортёра. " +
          "Верни ТОЛЬКО JSON с полями (пропусти то, чего нет): " +
          '{"origin":"CN|UZ","pieces":число,"chargeableKg":число,"goodsValue":число,' +
          '"currency":"CNY|USD|EUR|UZS|KZT","unitPrice":число,"incoterm":"EXW|FCA|DAP",' +
          '"originCert":boolean,"bazaarCeiling":число,"catalogRowId":"id из списка"}. ' +
          "Ты НЕ назначаешь ставки, курсы, пошлины или НДС. Код — только из списка:\n" +
          catalogList,
      },
      { role: "user", content: text.slice(0, 6000) },
    ]);

    if (!raw) return NextResponse.json({ ok: false, draft: {} });

    const json = extractJson(raw);
    if (!json) return NextResponse.json({ ok: false, draft: {} });

    // Граница ИИ: белый список полей, коды только из каталога.
    const draft = sanitizeExtract(json);
    return NextResponse.json({ ok: true, draft });
  } catch {
    return NextResponse.json({ ok: false, draft: {} }, { status: 200 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { chat } from "@/ai/server";
import {
  forkCandidates,
  prettyPercentContrast,
  getCatalogRow,
  isNumericallyFaithful,
} from "@/engine";
import type { Shipment } from "@/engine/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/ai/explain — модель объясняет развилку в ≤2 предложениях,
 * цитируя только переданные поля каталога. Числовая верность: каждая
 * цифра должна существовать в расчёте, иначе текст выбрасывается.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const shipment = body?.shipment as Shipment | undefined;
    if (!shipment || typeof shipment.description !== "string") {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    const candidates = forkCandidates(shipment);
    if (candidates.length === 0) {
      return NextResponse.json({ ok: false, text: null }, { status: 200 });
    }

    const facts = candidates
      .map(
        (c) =>
          `${c.row.nameRu} (${c.row.tnved}): ставка — ${c.whyRu}; пошлина на партию ${c.dutyKzt} ₸; дельта к дешёвому ${c.deltaVsCheapestKzt} ₸`,
      )
      .join("\n");
    const contrast = prettyPercentContrast(shipment);

    const knownNumbers = candidates.flatMap((c) => [
      c.dutyKzt,
      c.deltaVsCheapestKzt,
      c.totalTaxKzt,
      // Ставки из каталога модель цитировать может — выдумывать нет.
      c.row.duty.adValoremPct ?? 0,
      c.row.duty.specificEurPerKg ?? 0,
      c.row.duty.mfnAdValoremPct ?? 0,
      c.row.vatRatePct,
    ]);
    if (contrast) knownNumbers.push(contrast.deltaKzt, contrast.row.vatRatePct, contrast.row.duty.adValoremPct ?? 0);

    const raw = await chat(
      [
        {
          role: "system",
          content:
            "Ты объясняешь развилку кодов ТН ВЭД казахстанскому импортёру простым русским. " +
            "НЕ БОЛЕЕ 2 ПРЕДЛОЖЕНИЙ. Используй ТОЛЬКО факты ниже — никаких новых чисел, ставок и кодов. " +
            "Не предлагай занизить код: это штраф 25–50%.",
        },
        {
          role: "user",
          content:
            facts +
            (contrast
              ? `\nДля контраста: «${getCatalogRow("sportswear").nameRu}» дала бы экономию ${contrast.deltaKzt} ₸, но это чужой код.`
              : "") +
            "\nПочему первый код честный выбор? Ответ по-русски, без вступлений.",
        },
      ],
      { timeoutMs: 12_000 },
    );

    if (!raw) return NextResponse.json({ ok: false, text: null }, { status: 200 });

    // Числовая верность: цифры текста обязаны существовать в расчёте.
    if (!isNumericallyFaithful(raw, knownNumbers)) {
      return NextResponse.json({ ok: false, text: null }, { status: 200 });
    }

    return NextResponse.json({ ok: true, text: raw });
  } catch {
    return NextResponse.json({ ok: false, text: null }, { status: 200 });
  }
}

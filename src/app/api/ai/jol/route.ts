import { NextRequest, NextResponse } from "next/server";
import { chat } from "@/ai/server";
import { isNumericallyFaithful } from "@/engine/sanitize";

export const dynamic = "force-dynamic";

/**
 * POST /api/ai/jol — Жол отвечает ТОЛЬКО на основе контекста расчёта.
 * Числовая верность проверяется по цифрам контекста. Провал — ок,
 * клиент покажет детерминированную заготовку.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const question = String(body?.question ?? "").slice(0, 1000);
    const context = String(body?.context ?? "").slice(0, 4000);
    const history = Array.isArray(body?.history)
      ? (body.history as Array<{ role: string; text: string }>).slice(-6)
      : [];

    if (!question.trim() || !context.trim()) {
      return NextResponse.json({ ok: false, text: null }, { status: 200 });
    }

    // Известные числа контекста — для проверки верности ответа.
    const knownNumbers = (context.match(/-?\d[\d\s]*/g) ?? [])
      .map((s) => Number(s.replace(/[\s]/g, "")))
      .filter((n) => Number.isFinite(n));

    const raw = await chat(
      [
        {
          role: "system",
          content:
            "Ты Жол — помощник приложения JOLDA для казахстанского импортёра из Шымкента. " +
            "Отвечай по-русски, коротко (до 4 предложений), по-человечески, без канцелярита и восклицаний. " +
            "ПРАВИЛО: используй ТОЛЬКО цифры из КОНТЕКСТА ниже. Не придумывай ставки, курсы, сроки и проценты — " +
            "их считает программа, не ты. Если вопрос про разницу маршрутов — назови конкретные строки " +
            "(терминальная вилка, пошлина, НДС, простой), которые создают разницу. Если данных нет — так и скажи. " +
            "Не давай юридических советов: код подтверждает брокер.",
        },
        ...history.map((m) => ({
          role: m.role === "user" ? ("user" as const) : ("assistant" as const),
          content: String(m.text).slice(0, 1500),
        })),
        { role: "user", content: `КОНТЕКСТ РАСЧЁТА:\n${context}\n\nВОПРОС: ${question}` },
      ],
      { timeoutMs: 25_000 },
    );

    if (!raw) return NextResponse.json({ ok: false, text: null }, { status: 200 });
    if (!isNumericallyFaithful(raw, knownNumbers)) {
      return NextResponse.json({ ok: false, text: null }, { status: 200 });
    }
    return NextResponse.json({ ok: true, text: raw });
  } catch {
    return NextResponse.json({ ok: false, text: null }, { status: 200 });
  }
}

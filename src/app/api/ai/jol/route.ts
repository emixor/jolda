import { NextRequest, NextResponse } from "next/server";
import { chat } from "@/ai/server";
import { collectNumbers, isNumericallyFaithful } from "@/engine/sanitize";

export const dynamic = "force-dynamic";

/**
 * Детерминированная проверка «названных маршрутов»: если ответ модели
 * упоминает коридор, которого нет в контексте (например, «ж/д» для
 * узбекского товара), — это выдумка. Цифры могут быть честными, а
 * утверждение — нет; в ответ уходит черновик движка.
 */
const ROUTE_CLAIMS: Array<{ routeId: string; re: RegExp }> = [
  { routeId: "cn-rail", re: /ж\s*\/\s*д|железнодор|поезд|достык|алтынколь|(^|[^a-zа-яё])rail(?![a-zа-яё])/i },
  { routeId: "cn-truck", re: /хоргос|авто\s+через\s+хоргос|автомобильный\s+маршрут|cn-truck/i },
  { routeId: "uz-truck", re: /конысба|капланбек|ташкентск(?:ий|ая)|uz-truck/i },
];

function mentionsAbsentRoute(answer: string, context: string): boolean {
  return ROUTE_CLAIMS.some(
    (r) => r.re.test(answer) && !context.includes(`Маршрут ${r.routeId}`),
  );
}

/**
 * POST /api/ai/jol — Жол отвечает ТОЛЬКО на основе контекста расчёта.
 *
 * Граница честности: клиент присылает ДВА artefact'а — полный контекст
 * (по каждому маршруту: полка, фрахт, терминал, НДС, последняя миля)
 * и черновик ответа от движка (template). Модель может только ПЕРЕФРАЗИРОВАТЬ
 * черновик — не менять ни одной цифры. Провал числовой верности — в ответ
 * уходит сам черновик: правильный текст вместо молчания.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const question = String(body?.question ?? "").slice(0, 1000);
    const context = String(body?.context ?? "").slice(0, 6000);
    const template = String(body?.template ?? "").slice(0, 2000);
    const history = Array.isArray(body?.history)
      ? (body.history as Array<{ role: string; text: string }>).slice(-6)
      : [];

    if (!question.trim() || !context.trim()) {
      return NextResponse.json({ ok: false, text: null }, { status: 200 });
    }

    // Известные числа контекста и черновика — для проверки верности ответа.
    // Десятичные честно: «2,25 €/кг» даёт 2,25, а не 225.
    const knownNumbers = [...collectNumbers(context), ...collectNumbers(template)];

    if (!template.trim()) {
      // Черновика нет — работаем по-старому: только контекст + строгий промпт.
      const rawNoTemplate = await chat(
        [
          {
            role: "system",
            content:
              "Ты Жол — помощник приложения JOLDA для казахстанского импортёра из Шымкента. " +
              "Отвечай по-русски, коротко (до 4 предложений), по-человечески, без канцелярита и восклицаний. " +
              "ПРАВИЛО: используй ТОЛЬКО цифры из КОНТЕКСТА ниже. Не придумывай ставки, курсы, сроки и проценты — " +
              "их считает программа, не ты. Если данных нет — так и скажи. " +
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
      if (rawNoTemplate && isNumericallyFaithful(rawNoTemplate, knownNumbers) && !mentionsAbsentRoute(rawNoTemplate, context)) {
        return NextResponse.json({ ok: true, text: rawNoTemplate });
      }
      return NextResponse.json({ ok: false, text: null }, { status: 200 });
    }

    // Черновик есть: он — истина в последней инстанции. Модель украшает текст.
    const raw = await chat(
      [
        {
          role: "system",
          content:
            "Ты Жол — помощник приложения JOLDA для казахстанского импортёра из Шымкента. " +
            "Тебе дан ЧЕРНОВИК ОТВЕТА, который посчитала программа. Твоя работа — сделать его живее и понятнее, " +
            "НЕ БОЛЕЕ 4 предложений. ЗАПРЕЩЕНО: менять цифры, добавлять новые числа, проценты, даты и курсы, " +
            "противоречить черновику, выдумывать причины («одинаковы для обоих маршрутов» — нельзя, если этого нет в черновике). " +
            "Сомневаешься — верни черновик почти дословно. Не давай юридических советов: код подтверждает брокер.",
        },
        ...history.map((m) => ({
          role: m.role === "user" ? ("user" as const) : ("assistant" as const),
          content: String(m.text).slice(0, 1500),
        })),
        {
          role: "user",
          content: `КОНТЕКСТ РАСЧЁТА:\n${context}\n\nВОПРОС: ${question}\n\nЧЕРНОВИК ОТВЕТА (истина в последней инстанции):\n${template}\n\nПерефразируй черновик живее. Цифры не трогай.`,
        },
      ],
      { timeoutMs: 25_000 },
    );

    if (!raw) {
      // Модель молчит — отдаём черновик как готовый ответ.
      return NextResponse.json({ ok: true, text: template });
    }
    if (
      !isNumericallyFaithful(raw, [...knownNumbers, template]) ||
      mentionsAbsentRoute(raw, context)
    ) {
      // Модель врала цифрами или назвала коридор, которого нет, — черновик честнее.
      return NextResponse.json({ ok: true, text: template });
    }
    return NextResponse.json({ ok: true, text: raw });
  } catch {
    return NextResponse.json({ ok: false, text: null }, { status: 200 });
  }
}

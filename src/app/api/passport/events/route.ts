import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { appendEvent, getChain } from "@/lib/passport-server";

export const dynamic = "force-dynamic";

/**
 * POST /api/passport/events — добавить событие в цепочку обещания.
 *
 * Паспорт — слой доказательств: обещание не обязано существовать в
 * PromiseRecord (любой id допустим — так работают curl-тесты и демо).
 * Payload — произвольный объект, но дисциплину клиентского лица никто
 * не отменял: сюда НИКОГДА не уходят полка, маржа и курсы.
 */

const eventSchema = z.object({
  promisePublicId: z.string().min(1).max(24),
  type: z.enum([
    "PROMISE_FROZEN",
    "DOCS_CONFIRMED",
    "WEIGHT_DECLARED",
    "PHOTO_HASHED",
    "AUTOPSY_DONE",
    "NOTE",
  ]),
  payload: z.record(z.string(), z.unknown()),
});

/** Rate-limit-lite: не больше 30 POST в минуту с одного IP (паттерн /api/pools). */
const postHits = new Map<string, number[]>();
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (postHits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  hits.push(now);
  postHits.set(ip, hits);
  if (postHits.size > 200) {
    for (const [key, list] of postHits) {
      if (list.every((t) => now - t >= RATE_WINDOW_MS)) postHits.delete(key);
    }
  }
  return hits.length > RATE_LIMIT;
}

function clientIp(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

export async function POST(req: NextRequest) {
  try {
    if (rateLimited(clientIp(req))) {
      return NextResponse.json(
        { ok: false, error: "too many requests" },
        { status: 429 },
      );
    }

    const parsed = eventSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "bad payload", issues: parsed.error.issues.slice(0, 5) },
        { status: 400 },
      );
    }

    const { promisePublicId, type, payload } = parsed.data;
    const event = await appendEvent(promisePublicId, type, payload);
    const chain = await getChain(promisePublicId);
    return NextResponse.json({
      ok: true,
      event,
      verification: chain.verification,
      headSignature: chain.headSignature,
    });
  } catch (e) {
    console.error("passport events POST failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

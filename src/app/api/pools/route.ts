import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { poolPublicView } from "@/engine/pool";
import type { PoolPublicView } from "@/engine/pool";
import {
  DEMO_USER_KEY,
  MY_MEMBER_LABEL,
  ensureSeeded,
  joinPool,
  seedCapacityCbm,
  toPoolSpec,
} from "@/lib/pools-server";

export const dynamic = "force-dynamic";

/**
 * Доска попутчиков. Публичное лицо пула — это PoolPublicView из движка:
 * БЕЗ цен, потолков и контактов (приватность проверяется тестом движка).
 * Единственная «личная» деталь — отметка её собственного участника:
 * myMemberId на уровне пула + метка «Вы (Айгерим)» у её строки.
 */

export interface PoolBoardView extends PoolPublicView {
  /** id её строки участника в этом пуле (null — она не в пуле). */
  myMemberId: string | null;
}

const joinSchema = z.object({
  code: z.string().trim().min(3).max(40),
  cbm: z.number().finite().min(0.1).max(68),
  kg: z.number().finite().min(1).max(20_000),
  cargoClass: z.enum(["produce", "textile", "home", "electronics", "construction"]),
  readyDateIso: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "readyDateIso: YYYY-MM-DD"),
  label: z.string().trim().min(1).max(40).optional(),
});

/** Rate-limit-lite: не больше 20 POST в минуту с одного IP. */
const postHits = new Map<string, number[]>();
const RATE_LIMIT = 20;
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

/** GET /api/pools — доска: сид если пусто, каждая строка через движок. */
export async function GET() {
  try {
    const withMembers = await ensureSeeded();
    const capacity = seedCapacityCbm();
    const pools: PoolBoardView[] = withMembers.map(({ pool, members }) => {
      const myIdx = members.findIndex((m) => m.userKey === DEMO_USER_KEY);
      const view = poolPublicView(toPoolSpec(pool, members), capacity);
      return {
        ...view,
        // view.members идут в том же порядке, что и строки БД — метка по индексу.
        members: view.members.map((m, i) =>
          i === myIdx ? { ...m, label: MY_MEMBER_LABEL } : m,
        ),
        myMemberId: myIdx >= 0 ? members[myIdx].id : null,
      };
    });
    return NextResponse.json({ ok: true, pools });
  } catch (e) {
    console.error("pools GET failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

/** POST /api/pools — вступить в пул (отправляются только м³/кг/класс/дата). */
export async function POST(req: NextRequest) {
  try {
    if (rateLimited(clientIp(req))) {
      return NextResponse.json(
        { ok: false, error: "too many requests" },
        { status: 429 },
      );
    }

    const parsed = joinSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "bad payload", issues: parsed.error.issues.slice(0, 5) },
        { status: 400 },
      );
    }
    const { code, cbm, kg, cargoClass, readyDateIso } = parsed.data;
    const label = parsed.data.label ?? "Импортёр (вы)";

    const pool = await db.pool.findUnique({ where: { code } });
    if (!pool) {
      return NextResponse.json({ ok: false, error: "pool not found" }, { status: 404 });
    }

    const members = await db.poolMember.findMany({ where: { poolId: pool.id } });
    const mine = members.find((m) => m.userKey === DEMO_USER_KEY);
    if (mine) {
      return NextResponse.json(
        { ok: false, error: "already in this pool" },
        { status: 409 },
      );
    }

    const capacity = seedCapacityCbm();
    const totalCbm = members.reduce((s, m) => s + m.cbm, 0);
    if (totalCbm + cbm > capacity) {
      return NextResponse.json({ ok: false, error: "pool is full" }, { status: 409 });
    }

    const updated = await joinPool(code, { label, cbm, kg, cargoClass, readyDateIso });
    if (!updated) {
      return NextResponse.json({ ok: false, error: "pool not found" }, { status: 404 });
    }

    const myMember = updated.members.find((m) => m.userKey === DEMO_USER_KEY) ?? null;
    return NextResponse.json({
      ok: true,
      pool: {
        ...poolPublicView(toPoolSpec(updated.pool, updated.members), capacity),
        myMemberId: myMember?.id ?? null,
      },
    });
  } catch (e) {
    console.error("pools POST failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { CORRIDORS } from "@/engine/data";

export const dynamic = "force-dynamic";

const reportSchema = z.object({
  postId: z.enum(["konysbayeva", "kaplanbek"]),
  hours: z.number().finite().min(0).max(240),
  reporter: z.string().trim().min(1).max(60),
  note: z.string().max(200).optional().nullable(),
});

/** POST /api/reports — сообщение об очереди от человека. DEMO, не телеметрия. */
export async function POST(req: NextRequest) {
  try {
    const parsed = reportSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "bad report" }, { status: 400 });
    }
    const { postId, hours, reporter, note } = parsed.data;
    const row = await db.queueReport.create({
      data: {
        postId,
        hours: Math.round(hours),
        reporter,
        note: note?.trim() ? note.trim() : null,
        demo: true,
      },
    });
    return NextResponse.json({ ok: true, report: row });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

/** GET /api/reports — последние отчёты людей (имя + время всегда рядом). */
export async function GET() {
  try {
    const rows = await db.queueReport.findMany({
      orderBy: { observedAt: "desc" },
      take: 5,
    });
    const knownPosts = new Set<string>(CORRIDORS.posts.map((p) => p.id));
    return NextResponse.json({
      ok: true,
      reports: rows
        .filter((r) => knownPosts.has(r.postId))
        .map((r) => ({
          postId: r.postId,
          hours: r.hours,
          reporter: r.reporter,
          note: r.note,
          observedAt: r.observedAt.toISOString(),
        })),
    });
  } catch {
    return NextResponse.json({ ok: false, reports: [] }, { status: 200 });
  }
}

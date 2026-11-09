import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** POST /api/reports — сообщение об очереди от человека. DEMO, не телеметрия. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const hours = Number(body?.hours);
    const postId = String(body?.postId ?? "konysbayeva");
    const reporter = String(body?.reporter ?? "").slice(0, 60);
    const note = body?.note ? String(body.note).slice(0, 200) : null;
    if (!Number.isFinite(hours) || hours < 0 || hours > 240 || !reporter.trim()) {
      return NextResponse.json({ ok: false, error: "bad report" }, { status: 400 });
    }
    const row = await db.queueReport.create({
      data: {
        postId,
        hours: Math.round(hours),
        reporter: reporter.trim(),
        note,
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
    return NextResponse.json({
      ok: true,
      reports: rows.map((r) => ({
        postId: r.postId,
        hours: r.hours,
        reporter: r.reporter,
        note: r.note,
        observedAt: r.observedAt.toISOString(),
      })),
    });
  } catch {
    return NextResponse.json({ ok: true, reports: [] });
  }
}

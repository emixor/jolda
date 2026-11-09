import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import type { PromiseRecord } from "@/engine/types";

export const dynamic = "force-dynamic";

/** POST /api/promises — сохранить замороженное обещание. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const p = body as PromiseRecord;
    if (!p || !p.publicId || typeof p.shelfCostPerUnit !== "number") {
      return NextResponse.json({ ok: false, error: "bad payload" }, { status: 400 });
    }
    await db.promiseRecord.upsert({
      where: { publicId: p.publicId },
      create: {
        publicId: p.publicId,
        version: p.version ?? 1,
        parentPublicId: p.parentPublicId ?? null,
        fingerprint: p.fingerprint ?? "",
        storyId: p.shipment?.storyId ?? null,
        routeId: String(p.routeId ?? ""),
        postId: p.postId ?? null,
        catalogTnved: p.catalogRow?.tnved ?? "",
        shelfKzt: Math.round(p.shelfCostPerUnit),
        clientPriceKzt: Math.round(p.clientPrice ?? 0),
        totalKzt: Math.round(p.totalKzt ?? 0),
        validUntil: new Date(p.validUntilIso ?? new Date().toISOString()),
        payload: JSON.stringify(p),
      },
      update: {
        payload: JSON.stringify(p),
        fingerprint: p.fingerprint ?? "",
      },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("promise save failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

/** GET /api/promises — последние обещания (для архива и синка). */
export async function GET() {
  try {
    const rows = await db.promiseRecord.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return NextResponse.json({
      ok: true,
      promises: rows.map((r) => JSON.parse(r.payload)),
    });
  } catch {
    return NextResponse.json({ ok: true, promises: [] });
  }
}

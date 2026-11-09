import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { appendEvent } from "@/lib/passport-server";

export const dynamic = "force-dynamic";

/**
 * Обещание — это запись в аудит-логе, а не «облачная переменная»:
 *  - строгая схема (zod): мусор не проходит, 1e999 и битые даты — 400, не 500;
 *  - запись НЕИЗМЕНЯЕМА: повторный POST с тем же publicId и другим
 *    отпечатком — 409. Правка = новая версия с новым publicId и parentPublicId;
 *  - одинаковый повтор (тот же отпечаток) — идемпотентный ok.
 */

const publicIdRe = /^J-[A-HJ-NP-Z2-9]{6}$/;

const promisePayloadSchema = z.object({
  publicId: z.string().regex(publicIdRe),
  version: z.number().int().min(1).max(999),
  parentPublicId: z.string().regex(publicIdRe).nullable().optional(),
  createdAtIso: z.string().datetime(),
  validUntilIso: z.string().datetime(),
  fingerprint: z.string().length(8),
  routeId: z.enum(["cn-rail", "cn-truck", "uz-truck"]),
  postId: z.string().max(24).nullable().optional(),
  shelfCostPerUnit: z.number().finite().min(0).max(100_000_000),
  suggestedPrice: z.number().finite().min(0).max(100_000_000),
  clientPrice: z.number().finite().min(0).max(100_000_000),
  totalKzt: z.number().finite().min(0).max(10_000_000_000),
  arrivalLowDays: z.number().finite().min(0).max(400),
  arrivalHighDays: z.number().finite().min(0).max(400),
  includedRu: z.array(z.string().max(200)).max(12),
  excludedRu: z.array(z.string().max(200)).max(12),
  unitLabelRu: z.string().max(5),
  catalogRow: z.object({
    id: z.string().max(40),
    nameRu: z.string().max(120),
    tnved: z.string().max(20),
    unitKind: z.enum(["piece", "kg"]),
  }),
  shipment: z.object({
    storyId: z.string().max(40).optional(),
    description: z.string().max(500),
    origin: z.enum(["CN", "UZ"]),
    catalogRowId: z.string().max(40),
    pieces: z.number().finite().min(0).max(1_000_000),
    chargeableKg: z.number().finite().min(0).max(100_000),
    volumeM3: z.number().finite().min(0).max(10_000).nullable().optional(),
    goodsValue: z.number().finite().min(0).max(1_000_000_000),
    currency: z.enum(["KZT", "USD", "EUR", "CNY", "UZS"]),
    incoterm: z.enum(["EXW", "FCA", "DAP"]),
    originCertState: z.enum(["none", "promised", "verified"]),
    insuranceOn: z.boolean(),
    bazaarCeiling: z.number().finite().min(0).max(100_000_000).nullable(),
    targetMarginPct: z.number().finite().min(0).max(500),
  }),
});

/** POST /api/promises — сохранить замороженное обещание (create-only). */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = promisePayloadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "bad payload", issues: parsed.error.issues.slice(0, 5) },
        { status: 400 },
      );
    }
    const p = parsed.data;

    // Неизменяемость: существующая запись с другим отпечатком не перезаписывается.
    const existing = await db.promiseRecord.findUnique({ where: { publicId: p.publicId } });
    if (existing && existing.fingerprint !== p.fingerprint) {
      return NextResponse.json(
        { ok: false, error: "immutable: freeze a new version instead" },
        { status: 409 },
      );
    }
    if (existing) {
      // Идемпотентный повтор того же обещания — ок.
      return NextResponse.json({ ok: true });
    }

    await db.promiseRecord.create({
      data: {
        publicId: p.publicId,
        version: p.version,
        parentPublicId: p.parentPublicId ?? null,
        fingerprint: p.fingerprint,
        storyId: p.shipment.storyId ?? null,
        routeId: p.routeId,
        postId: p.postId ?? null,
        catalogTnved: p.catalogRow.tnved,
        shelfKzt: Math.round(p.shelfCostPerUnit),
        clientPriceKzt: Math.round(p.clientPrice),
        totalKzt: Math.round(p.totalKzt),
        validUntil: new Date(p.validUntilIso),
        payload: JSON.stringify(body),
      },
    });

    // Паспорт груза: первое событие цепочки — «обещание заморожено».
    // Payload — КЛИЕНТСКОЕ лицо: без полки, маржи и курсов. Провал паспорта
    // не должен ломать заморозку обещания — паспорт догонит следующим событием.
    try {
      await appendEvent(p.publicId, "PROMISE_FROZEN", {
        publicId: p.publicId,
        version: p.version,
        fingerprint: p.fingerprint,
        clientPriceKzt: Math.round(p.clientPrice),
        arrivalLowDays: p.arrivalLowDays,
        arrivalHighDays: p.arrivalHighDays,
        tnved: p.catalogRow.tnved,
        pieces: p.shipment.pieces,
        includedRu: p.includedRu,
      });
    } catch (pe) {
      console.error("passport PROMISE_FROZEN append failed", pe);
    }

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("promise save failed", e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

/**
 * GET /api/promises — убран намеренно: публичный список полных снимков
 * раскрывал бы чужие коммерческие данные (цены поставщиков, курсы, маржу).
 * Расшаривание — только по ссылке /api/promises/[id] с клиентским белым списком.
 */

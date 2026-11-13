import { NextResponse } from "next/server";
import { TOOL_MANIFEST } from "@/lib/agent/tools";

export const dynamic = "force-dynamic";

/**
 * GET /api/agent/tools — манифест инструментов для UI
 * (бейдж «11 инструментов», подсказки, документация).
 */
export async function GET() {
  return NextResponse.json({ ok: true, tools: TOOL_MANIFEST });
}

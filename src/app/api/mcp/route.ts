import { NextRequest, NextResponse } from "next/server";
import { TOOL_MANIFEST, ToolError, runReadTool } from "@/lib/agent/tools";

export const dynamic = "force-dynamic";

/**
 * POST /api/mcp — JSON-RPC 2.0 шлюз к инструментам Жола (MCP).
 *
 * Только ЧТЕНИЕ: инструменты записи архитектурно отсечены (-32000) —
 * внешний MCP-клиент не может изменить данные без человека в JOLDA UI.
 * Никогда не 5xx: любые сбои — JSON-RPC ошибками.
 */

interface JsonRpcBody {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

function rpcResult(id: unknown, result: unknown): NextResponse {
  return NextResponse.json({ jsonrpc: "2.0", id: id ?? null, result });
}

function rpcError(id: unknown, code: number, message: string): NextResponse {
  return NextResponse.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

function echoId(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const id = (body as JsonRpcBody).id;
  return typeof id === "number" || typeof id === "string" || id === null ? id : null;
}

export async function GET() {
  return NextResponse.json(
    { ok: false, error: "MCP: только POST (JSON-RPC 2.0)" },
    { status: 405 },
  );
}

export async function POST(req: NextRequest) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return rpcError(null, -32600, "Invalid Request: тело не является JSON");
    }

    const rpc = body as JsonRpcBody;
    const isObject = !!rpc && typeof rpc === "object" && !Array.isArray(rpc);
    if (!isObject || rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
      return rpcError(
        echoId(body),
        -32600,
        "Invalid Request: ожидается объект JSON-RPC 2.0 с полем method",
      );
    }
    const id = echoId(body);

    switch (rpc.method) {
      case "initialize":
        return rpcResult(id, {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "jolda-agent", version: "1.0.0" },
        });

      case "tools/list":
        return rpcResult(id, {
          tools: TOOL_MANIFEST.map((t) => ({
            name: t.name,
            description: t.descriptionRu,
            inputSchema: t.inputSchema,
          })),
        });

      case "tools/call": {
        const params = (rpc.params ?? {}) as { name?: unknown; arguments?: unknown };
        const name = typeof params.name === "string" ? params.name : "";
        const args =
          params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : {};
        const entry = TOOL_MANIFEST.find((t) => t.name === name);
        if (!entry) {
          return rpcResult(id, {
            content: [{ type: "text", text: `неизвестный инструмент «${name}»` }],
            isError: true,
          });
        }
        // КЛЮЧЕВАЯ ЗАЩИТА: MCP не мутирует. Подтверждение — только в JOLDA UI.
        if (!entry.readOnly) {
          return rpcError(
            id,
            -32000,
            "write tools require interactive approval in the JOLDA UI",
          );
        }
        try {
          const result = await runReadTool(name, args);
          return rpcResult(id, {
            content: [{ type: "text", text: JSON.stringify(result) }],
          });
        } catch (e) {
          const msg = e instanceof ToolError ? e.message : "инструмент сломался";
          return rpcResult(id, { content: [{ type: "text", text: msg }], isError: true });
        }
      }

      default:
        return rpcError(id, -32601, `Method not found: ${String(rpc.method)}`);
    }
  } catch {
    return rpcError(null, -32603, "Internal error (обработано, не 5xx)");
  }
}

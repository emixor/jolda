/**
 * Карта водителя: одно касание — маршрут, пост, бумаги в кабине.
 *
 * Правило лица: водителю — дорога и документы. Ни одной цены, ни одной
 * маржи: экономику видит только владелец обещания. Очередь поста —
 * наблюдение с вилкой, не обещание диспетчера.
 */
import type { Shipment, PostId, RouteId, PreflightResult } from "./types";
import { getRoute, getPost, getCatalogRow } from "./data";
import { formatNum } from "./money";

export interface DriverHandoff {
  textRu: string;
  postName: string;
  queueHours: [number, number] | null;
  docCount: number;
}

/**
 * Текст для водителя по выбранному маршруту. Пост — из квоты (выбранный
 * в приложении) или маршрутный по умолчанию (граница маршрута).
 */
export function driverHandoff(
  shipment: Shipment,
  quote: { routeId: RouteId; postId?: PostId | null },
  preflight: PreflightResult,
): DriverHandoff {
  const route = getRoute(quote.routeId);
  const row = getCatalogRow(shipment.catalogRowId);
  const post = getPost(quote.postId ?? route.defaultPostId ?? route.borderPostId ?? "");
  const queue = post?.queueHoursRange ?? null;
  const docs = preflight.items.filter((i) => i.severity === "blocking");
  const place = shipment.dapPlace?.trim() || "склад получателя, Шымкент";
  const unitWord = row.unitKind === "kg" ? "кг" : "шт";

  const lines: string[] = [];
  lines.push("КАРТА РЕЙСА · JOLDA");
  lines.push(`Маршрут: ${route.nameRu}`);
  if (post) {
    lines.push(
      `Пост: ${post.name} · ${post.border}` +
        (queue ? ` · план очереди ${queue[0]}–${queue[1]} ч (наблюдение, не обещание)` : " · очередь не моделируется"),
    );
  }
  lines.push(`Инкотерм: ${shipment.incoterm} — до места: ${place}`);
  lines.push(
    `Груз: ${row.nameRu} · ${formatNum(shipment.pieces)} ${unitWord} · ${formatNum(
      Math.round(shipment.chargeableKg),
    )} кг${shipment.volumeM3 ? ` · ${shipment.volumeM3.toString().replace(".", ",")} м³` : ""}`,
  );
  lines.push("");
  lines.push("Бумаги в кабине (блокирующие, без них не едем):");
  for (const d of docs) lines.push(`— ${d.labelRu}`);
  lines.push("");
  lines.push("Экономика — не водителю: в этой карте нет ни одной цены.");

  return {
    textRu: lines.join("\n"),
    postName: post?.name ?? "—",
    queueHours: queue,
    docCount: docs.length,
  };
}

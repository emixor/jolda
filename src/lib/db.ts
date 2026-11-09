import { PrismaClient } from "@prisma/client";
import path from "path";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
}

/**
 * SQLite-путь из DATABASE_URL может быть относительным («свежий клон» должен
 * подниматься без правок). Prisma CLI считает его от prisma/schema.prisma,
 * рантайм-клиент — от корня проекта. Резолвим сами: относительно каталога
 * prisma/, чтобы обе стороны смотрели на один и тот же файл.
 */
function resolveDbUrl(url: string | undefined): string | undefined {
  if (!url || !url.startsWith("file:")) return url;
  const rel = url.slice("file:".length);
  if (rel.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(rel)) return url; // абсолютный
  return "file:" + path.resolve(process.cwd(), "prisma", rel);
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasources: { db: { url: resolveDbUrl(process.env.DATABASE_URL) } },
    // Шумные query-логи — только в разработке; в проде — только ошибки.
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  })

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db

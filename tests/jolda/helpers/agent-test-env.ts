/**
 * Общая тестовая среда агента Жол: БД + сброс.
 *
 * bun test гоняет файлы последовательно в ОДНОМ процессе (проверено),
 * а @/lib/db кеширует PrismaClient в globalThis — значит, все тестовые
 * файлы процесса обязаны смотреть на ОДНУ базу. Поэтому агентные тесты
 * используют ту же api-tests.db, что и api-routes.test.ts: при полном
 * прогоне сьют api-routes своим force-reset подчищает за нами, а клиент
 * Prisma переживает force-reset живым (SQLite пересоздаётся на месте).
 *
 * force-reset выполняем РОВНО ОДИН раз на процесс: флаг модуля живёт
 * до конца прогона, второй файл его просто видит.
 */
process.env.DATABASE_URL = "file:/home/z/my-project/db/api-tests.db";

import { execSync } from "node:child_process";
import path from "node:path";

export const AGENT_TEST_DB = process.env.DATABASE_URL;
const ROOT = path.resolve(import.meta.dir, "../../..");

let ready = false;

/** Схема в тестовую базу: один раз за процесс. */
export async function ensureAgentTestDb(): Promise<void> {
  if (ready) return;
  execSync("bunx prisma db push --force-reset --skip-generate", {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: AGENT_TEST_DB },
    stdio: "pipe",
  });
  ready = true;
}

/**
 * Чистый лист между файлами/сьютами: мой файл не должен наследовать
 * (и оставлять) данные, которые сломают чужие предположения.
 */
export async function wipeAgentTables(): Promise<void> {
  const { db } = await import("@/lib/db");
  await db.agentMessage.deleteMany();
  await db.agentAction.deleteMany();
  await db.poolMember.deleteMany();
  await db.pool.deleteMany();
  await db.queueReport.deleteMany();
  await db.referenceFact.deleteMany();
  await db.uploadFile.deleteMany();
  await db.promiseRecord.deleteMany();
}

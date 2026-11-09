/**
 * Серверные помощники доски «Попутчики»: сид демо-пула, маппинг строк БД
 * в чистый тип движка PoolSpec. Ни одна функция здесь не считает деньги —
 * весь расчёт долей и полок делает движок (src/engine/pool.ts).
 *
 * Приватность по конструкции: в БД у участника нет ни цен, ни потолков,
 * ни контактов — только м³, кг, класс груза и дата готовности.
 */
import { db } from "@/lib/db";
import poolsSeed from "@/data/pools.json";
import type { PoolSpec, CargoClass, PoolMemberSpec } from "@/engine/pool";

/** Демо-пользователь: Айгерим. Один ключ на всю доску — это DEMO. */
export const DEMO_USER_KEY = "demo-aigerim";

/** Её метка на доске — UI помечает её участника по этой строке. */
export const MY_MEMBER_LABEL = "Вы (Айгерим)";

const CARGO_CLASSES: readonly CargoClass[] = [
  "produce",
  "textile",
  "home",
  "electronics",
  "construction",
];

interface SeedMember {
  label: string;
  cbm: number;
  kg: number;
  cargoClass: string;
  readyDateIso: string;
  optIn: boolean;
}

interface SeedPool {
  code: string;
  origin: string;
  cityRu: string;
  routeId: string;
  readyWindowDays: number;
  demo: boolean;
  members: SeedMember[];
}

function seedPools(): SeedPool[] {
  return (poolsSeed as { pools: SeedPool[] }).pools;
}

/** Ёмкость контейнера из сида — единая точка правды для полосы заполнения. */
export function seedCapacityCbm(): number {
  return (poolsSeed as { capacityCbm?: number }).capacityCbm ?? 68;
}

type PoolRow = Awaited<ReturnType<typeof db.pool.findMany>>[number];
type MemberRow = Awaited<ReturnType<typeof db.poolMember.findMany>>[number];

export interface PoolWithMembers {
  pool: PoolRow;
  members: MemberRow[];
}

/**
 * Сид: если таблица пула пуста — раскладываем демо-доску из src/data/pools.json.
 * Демо-участники пишутся с userKey null: «Вы (Айгерим)» появляется только
 * после явного вступления. Идемпотентно: второй вызов ничего не добавляет.
 */
export async function ensureSeeded(): Promise<PoolWithMembers[]> {
  const existing = await getPoolsWithMembers();
  if (existing.length > 0) return existing;

  for (const p of seedPools()) {
    const routeId = p.routeId === "cn-truck" ? "cn-truck" : "cn-rail";
    const created = await db.pool.create({
      data: {
        code: p.code,
        origin: p.origin === "UZ" ? "UZ" : "CN",
        cityRu: p.cityRu,
        routeId,
        readyWindowDays: p.readyWindowDays,
        demo: p.demo !== false,
      },
    });
    for (const m of p.members) {
      await db.poolMember.create({
        data: {
          poolId: created.id,
          label: m.label,
          cbm: m.cbm,
          kg: m.kg,
          cargoClass: m.cargoClass,
          readyDateIso: m.readyDateIso,
          optIn: m.optIn,
          userKey: null,
        },
      });
    }
  }
  return getPoolsWithMembers();
}

/**
 * Доска целиком: пулы по createdAt, участники по joinedAt.
 * Связь Pool↔PoolMember в схеме не объявлена — собираем в JS: два запроса
 * дешевле JOIN-а на демо-объёме, а типы движка получаем без `include`.
 */
export async function getPoolsWithMembers(): Promise<PoolWithMembers[]> {
  const pools = await db.pool.findMany({ orderBy: { createdAt: "asc" } });
  const members = await db.poolMember.findMany({ orderBy: { joinedAt: "asc" } });
  const byPool = new Map<string, MemberRow[]>();
  for (const m of members) {
    const list = byPool.get(m.poolId) ?? [];
    list.push(m);
    byPool.set(m.poolId, list);
  }
  return pools.map((pool) => ({ pool, members: byPool.get(pool.id) ?? [] }));
}

export interface JoinMemberInput {
  label: string;
  cbm: number;
  kg: number;
  cargoClass: CargoClass;
  readyDateIso: string;
}

/**
 * Вступить в пул: создаёт строку участника с userKey демо-пользователя и
 * optIn = true. Возвращает обновлённый пул с участниками или null, если код
 * пула неизвестен.
 */
export async function joinPool(
  code: string,
  member: JoinMemberInput,
): Promise<PoolWithMembers | null> {
  const pool = await db.pool.findUnique({ where: { code } });
  if (!pool) return null;
  await db.poolMember.create({
    data: {
      poolId: pool.id,
      label: member.label,
      cbm: member.cbm,
      kg: member.kg,
      cargoClass: member.cargoClass,
      readyDateIso: member.readyDateIso,
      optIn: true,
      userKey: DEMO_USER_KEY,
    },
  });
  const all = await getPoolsWithMembers();
  return all.find((p) => p.pool.id === pool.id) ?? null;
}

/** Выйти из пула (демо-гигиена). true — строка была и удалена. */
export async function leavePool(memberId: string): Promise<boolean> {
  const row = await db.poolMember.findUnique({ where: { id: memberId } });
  if (!row) return false;
  await db.poolMember.delete({ where: { id: memberId } });
  return true;
}

/** Строка БД → чистый тип движка. routeId сужаем до двух CN-маршрутов. */
export function toPoolSpec(pool: PoolRow, members: MemberRow[]): PoolSpec {
  const specMembers: PoolMemberSpec[] = members.map((m) => ({
    label: m.label,
    cbm: m.cbm,
    kg: m.kg,
    cargoClass: asCargoClass(m.cargoClass),
    readyDateIso: m.readyDateIso,
    optIn: m.optIn,
  }));
  return {
    code: pool.code,
    origin: pool.origin === "UZ" ? "UZ" : "CN",
    cityRu: pool.cityRu,
    readyWindowDays: pool.readyWindowDays,
    routeId: pool.routeId === "cn-truck" ? "cn-truck" : "cn-rail",
    demo: pool.demo,
    members: specMembers,
  };
}

function asCargoClass(v: string): CargoClass {
  return (CARGO_CLASSES as readonly string[]).includes(v)
    ? (v as CargoClass)
    : "textile";
}

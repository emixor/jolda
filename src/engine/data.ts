/**
 * Доступ к данным с типами. JSON-файлы — единственный источник ставок.
 */
import assumptionsJson from "@/data/assumptions.json";
import routesJson from "@/data/routes.json";
import corridorsJson from "@/data/corridors.json";
import catalogJson from "@/data/catalog.json";
import storiesJson from "@/data/stories.json";
import invoicesJson from "@/data/invoices.json";
import { RULES, isRuleActive } from "@/data/rules";
import type {
  CatalogRow,
  CurrencyCode,
  FxRates,
  Incoterm,
  Origin,
  OriginCertState,
  PostId,
  RouteId,
  Shipment,
  Verdict,
} from "./types";

export interface Assumptions {
  asOf: string;
  asOfLabel: string;
  fx: {
    usdKzt: number;
    eurKzt: number;
    cnyKzt: number;
    uzsKzt: number;
    label: string;
    note: string;
    anchor: string;
  };
  brokerFeeKzt: number;
  insuranceRatePct: number;
  annualCapitalRatePct: number;
  deferral: {
    nbkBaseRatePct: number;
    baseRateNote: string;
    dayCountBasis: number;
    maxDaysWithInterest: number;
    interestFreeMaxDays: number;
    interestFreeNote: string;
  };
  targetMarginPctDefault: number;
  promiseValidHours: number;
  /** Объёмный вес фрахта: кг на 1 м³ (модель сборных перевозок). */
  volumetricKgPerM3: number;
  volumetricNote: string;
  tariffVersion: string;
}

export interface RouteDef {
  id: RouteId;
  nameRu: string;
  nameKz: string;
  origin: Origin;
  mode: string;
  freight: {
    usdPerKg?: number;
    minChargeableKg?: number;
    minChargeUsd?: number;
    containerLikeKgThreshold?: number;
    containerLikeNote?: string;
    flatUsdUnder1500kg?: number;
    usdPerKgOver1500?: number;
    /** Тариф консолидации: цена/кг для пула от 1000 кг оплачиваемого веса. */
    pooledUsdPerKgOver1000?: number;
  };
  terminal: {
    kind: "range" | "flat" | "queue";
    minUsd?: number;
    maxUsd?: number;
    flatUsd?: number;
    baseUsd?: number;
    usdPerQueueHour?: number;
    /** Договорная (справедливая) ставка терминала, USD — для честной подписи к вилке. */
    contractUsd?: number;
    /** Обработка консигнации на перегрузке — плоско на партию, USD. */
    perConsignmentUsd?: number;
    /** Ёмкость контейнера (м³) для пропорции «м³-доля контейнерной вилки». */
    containerCbm?: number;
    note: string;
  };
  borderPostId?: string;
  borderPostIds?: string[];
  defaultPostId?: string;
  cvFreightShare: number;
  transitDays: [number, number];
  roadHours?: number;
  slipDays: number;
  lastMileUsd: number;
  distanceKm: number;
  co2GramsPerTonKm: number;
}

export interface PostDef {
  id: PostId;
  name: string;
  border: string;
  strain: "high" | "moderate" | "closed" | string;
  queueHoursRange: [number, number] | null;
  confidence: "high" | "medium" | "model" | string;
  status: string;
  summary: string;
  caveat?: string;
  facts: string[];
  sourceIds: string[];
  spreadUsd?: [number, number];
  type?: string;
  freight?: boolean;
}

export interface StoryFixture {
  description: string;
  origin: Origin;
  catalogRowId: string;
  pieces: number;
  chargeableKg: number;
  volumeM3?: number | null;
  goodsValue: number;
  currency: CurrencyCode;
  unitPrice?: number;
  incoterm: Incoterm;
  dapPlace?: string;
  originCertState: OriginCertState;
  insuranceOn: boolean;
  bazaarCeiling: number | null;
  targetMarginPct: number;
  lastMileOverrideUsd?: number;
  uzPostId?: PostId | null;
}

export interface Story {
  id: string;
  chip: string;
  chipKz: string;
  title: string;
  default: boolean;
  message: string;
  fixture: StoryFixture;
  teaching: string;
}

export const ASSUMPTIONS = assumptionsJson as Assumptions;
export const ROUTES = (routesJson as unknown as { routes: RouteDef[] }).routes;
export const CATALOG = (catalogJson as unknown as { rows: CatalogRow[] }).rows;
export const STORIES = (storiesJson as unknown as { stories: Story[] }).stories;
export const INVOICES = invoicesJson as {
  note: string;
  invoices: Array<{
    id: string;
    title: string;
    storyId: string;
    routeId: string;
    text: string;
    label: string;
  }>;
};

/**
 * Сбор за декларацию — ЕДИНСТВЕННАЯ точка правды: реестр правил.
 * В движке не осталось литералов «25950»: landed/autopsy/fork читают отсюда,
 * а тест данных сверяет движок с реестром. Модель и «что-если» его не меняют.
 *
 * Правило — запись с окном действия: asOf решает, какое окно считать.
 * Дата не передана — сегодняшнее окно (2026). Дата вне известных окон —
 * честный отказ: движок не extrapolирует ставку сбора в неизвестность.
 */
export class FeeWindowError extends Error {}

export function declarationFeeKzt(asOfIso?: string): number {
  const asOf = asOfIso ?? ASSUMPTIONS.asOf;
  const candidates = [RULES.declarationFee2025, RULES.declarationFee].filter(
    (r) => isRuleActive(r, asOf),
  );
  const rule = candidates[candidates.length - 1];
  if (!rule) {
    throw new FeeWindowError(
      `Сбор за декларацию на дату ${asOf} неизвестен: вне окон правил (известно: 2025, 2026+). Движок не экстраполирует — уточните сбор у брокера.`,
    );
  }
  const fee = rule.value;
  if (typeof fee !== "number" || !Number.isFinite(fee) || fee <= 0) {
    // Реестр сломан — это ошибка данных, а не повод молча считать ноль.
    throw new Error("declaration fee rule value is not a positive number");
  }
  return Math.round(fee);
}

/** Сбор по окну — для UI «машины времени»: какое окно действует на дату. */
export function declarationFeeRuleId(asOfIso?: string): string {
  const asOf = asOfIso ?? ASSUMPTIONS.asOf;
  const candidates = [RULES.declarationFee2025, RULES.declarationFee].filter(
    (r) => isRuleActive(r, asOf),
  );
  return candidates[candidates.length - 1]?.id ?? "";
}
export const CORRIDORS = corridorsJson as {
  asOf: string;
  asOfLabel: string;
  summaryNote: string;
  posts: PostDef[];
  middleCorridor: {
    title: string;
    freightMt2024: number;
    freightMt2025: number;
    teu2024: number;
    teu2025: number;
    teuJanAug2026: number;
    teuYoyPct: number;
    transitDaysBefore: number;
    transitDaysNow: string;
    presidentQuote: string;
    sourceIds: string[];
  };
};

export function getRoute(id: RouteId): RouteDef {
  const r = ROUTES.find((x) => x.id === id);
  if (!r) throw new Error(`route not found: ${id}`);
  return r;
}

export function getCatalogRow(id: string): CatalogRow {
  const r = CATALOG.find((x) => x.id === id);
  if (!r) throw new Error(`catalog row not found: ${id}`);
  return r;
}

export function getPost(id: PostId | string): PostDef | undefined {
  return CORRIDORS.posts.find((p) => p.id === id);
}

export function getStory(id: string): Story | undefined {
  return STORIES.find((s) => s.id === id);
}

export function fxFromAssumptions(): FxRates {
  return {
    usdKzt: ASSUMPTIONS.fx.usdKzt,
    eurKzt: ASSUMPTIONS.fx.eurKzt,
    cnyKzt: ASSUMPTIONS.fx.cnyKzt,
    uzsKzt: ASSUMPTIONS.fx.uzsKzt,
  };
}

export function storyToShipment(story: Story): Shipment {
  const f = story.fixture;
  return {
    storyId: story.id,
    description: f.description,
    origin: f.origin,
    catalogRowId: f.catalogRowId,
    pieces: f.pieces,
    chargeableKg: f.chargeableKg,
    volumeM3: f.volumeM3 ?? null,
    goodsValue: f.goodsValue,
    currency: f.currency,
    unitPrice: f.unitPrice,
    incoterm: f.incoterm,
    dapPlace: f.dapPlace,
    originCertState: f.originCertState,
    insuranceOn: f.insuranceOn,
    bazaarCeiling: f.bazaarCeiling,
    targetMarginPct: f.targetMarginPct,
    lastMileOverrideUsd: f.lastMileOverrideUsd,
    uzPostId: f.uzPostId ?? null,
  };
}

export const VERDICT_RANK: Record<Verdict, number> = {
  BURN: 0,
  NO_SELL: 1,
  TIGHT: 2,
  SELLS: 3,
};

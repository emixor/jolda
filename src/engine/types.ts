/**
 * Типы движка. Движок — чистые функции без React и без сети.
 * Деньги внутри — целые тенге (см. money.ts).
 */

export type CurrencyCode = "KZT" | "USD" | "EUR" | "CNY" | "UZS";
export type Origin = "CN" | "UZ";
export type Incoterm = "EXW" | "FCA" | "DAP";
export type RouteId = "cn-rail" | "cn-truck" | "uz-truck";
export type PostId = "konysbayeva" | "kaplanbek" | "zhibekzholy" | "khorgos" | "dostyk";
export type DelayClass = "textile" | "home" | "produce" | "construction" | "electronics";
export type Verdict = "SELLS" | "TIGHT" | "NO_SELL" | "BURN";
export type DutyKind = "pct" | "combined" | "zero-with-origin";

/**
 * Состояние сертификата происхождения — это доказательство, а не обещание.
 * none — сертификата нет; promised — поставщик пообещал (в расчёте консервативно
 * берём резервный тариф); verified — СТ-1 в руках и проверен (только тогда 0%).
 */
export type OriginCertState = "none" | "promised" | "verified";

export interface FxRates {
  usdKzt: number;
  eurKzt: number;
  cnyKzt: number;
  uzsKzt: number;
}

export interface CatalogDuty {
  kind: DutyKind;
  adValoremPct?: number;
  specificEurPerKg?: number;
  mfnAdValoremPct?: number;
  specificNote?: string;
}

export interface CatalogRow {
  id: string;
  nameRu: string;
  nameKz: string;
  tnved: string;
  originDefault: Origin;
  /** true — классификация предварительная: код подтверждает брокер по образцу/составу. */
  classificationProvisional?: boolean;
  classificationNote?: string;
  duty: CatalogDuty;
  vatRatePct: number;
  excisePct: number;
  unitKind: "piece" | "kg";
  delayClass: DelayClass;
  docs: string[];
  riskNotes: string[];
  keywords: string[];
  illustrative: boolean;
  validFrom?: string;
  validTo?: string;
}

/** Ввод от пользователя: что она знает о партии. */
export interface Shipment {
  storyId?: string;
  description: string;
  origin: Origin;
  catalogRowId: string;
  pieces: number;
  /** Фактический вес, кг. Пошлина по €/кг считается по нему. */
  chargeableKg: number;
  /** Объём партии, м³ (если известен) — для объёмного веса фрахта. */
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

export type LineKey =
  | "goods"
  | "freight"
  | "insurance"
  | "customsValue"
  | "duty"
  | "excise"
  | "fee"
  | "vat"
  | "terminal"
  | "broker"
  | "lastMile"
  | "queueIdle"
  | "delayRisk"
  | "spoilage"
  | "total"
  | "shelf";

export type LineStatus = "model" | "rule" | "fixed";

export interface WaterfallLine {
  key: LineKey;
  amountKzt: number;
  /** true — строка уже сидит в цене поставщика (DAP), серым в UI */
  includedInGoods: boolean;
  status: LineStatus;
  formulaRu: string;
  ruleId?: string;
  rangeMinKzt?: number;
  rangeMaxKzt?: number;
  /** «Справедливая» альтернатива (для терминальной лотереи — договорная ставка). */
  fairKzt?: number;
}

export interface DutyResult {
  dutyKzt: number;
  kind: DutyKind;
  appliedRateNote: string;
  formulaRu: string;
  warnings: DutyWarning[];
}

export interface DutyWarning {
  code:
    | "NO_ORIGIN"
    | "TARIFF_EXPIRED"
    | "TARIFF_NOT_YET"
    | "PHARMA_OUT_OF_SCOPE"
    | "NO_PREFERENCE_CHINA"
    | "POST_UNAVAILABLE"
    | "VOLUME_UNKNOWN";
  textRu: string;
}

export interface EtaWindow {
  p10Days: number;
  p50Days: number;
  p90Days: number;
  lowDays: number;
  highDays: number;
}

export interface RouteQuote {
  routeId: RouteId;
  applicable: boolean;
  inapplicableReasonRu?: string;
  postId?: PostId;
  /** Расчётная дата правил (машина времени): окно ставки НДС/сбора/пошлины. */
  asOfIso: string;
  /** Эффективная ставка НДС, разрешённая по asOf (12% до 2026, 16% после). */
  vatRatePctEffective: number;
  eta: EtaWindow;
  waterfall: WaterfallLine[];
  customsValueKzt: number;
  dutyKzt: number;
  vatKzt: number;
  /** Дельта к миру 12% (сам «призрак» = vatKzt − это число). Имя оставлено ради совместимости снапшотов. */
  vatGhostKzt: number;
  feeKzt: number;
  freightKzt: number;
  queueIdleKzt: number;
  /** Эффективная верхняя граница очереди, заложенная в расчёт (часы; 0 — не моделируется). */
  queueHoursHigh: number;
  totalKzt: number;
  units: number;
  shelfCostPerUnit: number;
  /** Стоимость денег в пути на единицу: партия × ставка × дни / 365 / единицы. */
  capitalCostPerUnitKzt: number;
  /** Полка + стоимость денег: честный рейтинг, когда вердикты равны. */
  cashAdjustedShelfPerUnit: number;
  suggestedPrice: number;
  marginOnSuggestedPct: number;
  verdict: Verdict;
  verdictReasonRu: string;
  riskSentenceRu: string;
  warnings: DutyWarning[];
  co2Kg: number;
  isWinner: boolean;
  containerLike: boolean;
  /** Терминал: справедливая (договорная) доля, ₸ — и вилка в USD, если лотерея. */
  terminalFairKzt: number | null;
  terminalRangeUsd: [number, number] | null;
  /** Доля партии в контейнере (м³ / ёмкость), 0–1; null — объём неизвестен. */
  terminalSharePct: number | null;
  terminalKzt: number;
  lastMileKzt: number;
  brokerKzt: number;
  freightToBorderKzt: number;
  insuranceKzt: number;
}

export interface LandedResult {
  shipment: Shipment;
  catalogRow: CatalogRow;
  quotes: RouteQuote[];
  winnerRouteId: RouteId | null;
  computedAtIso: string;
  asOf: string;
  /** Эффективные курсы, реально использованные в расчёте (включая «что-если»). */
  fxUsed: FxRates;
}

export interface PreflightItem {
  code: string;
  labelRu: string;
  hintRu: string;
  severity: "blocking" | "warning" | "info";
  sourceCatalogDoc: string;
}

export interface PreflightResult {
  items: PreflightItem[];
  blockingCount: number;
}

export interface PromiseRecord {
  id: string;
  publicId: string;
  version: number;
  parentPublicId?: string;
  createdAtIso: string;
  validUntilIso: string;
  fingerprint: string;
  routeId: RouteId;
  postId?: PostId | null;
  shipment: Shipment;
  catalogRow: Pick<
    CatalogRow,
    "id" | "nameRu" | "tnved" | "unitKind"
  >;
  fx: FxRates;
  tariffVersion: string;
  weatherAsOf: string;
  queueAssumptionHours: number | null;
  shelfCostPerUnit: number;
  suggestedPrice: number;
  clientPrice: number;
  arrivalLowDays: number;
  arrivalHighDays: number;
  includedRu: string[];
  excludedRu: string[];
  unitLabelRu: string;
  totalKzt: number;
  /** Замороженные строки водопада — чтобы вскрытие сравнивало с тем, что реально обещали. */
  freightKzt: number;
  freightToBorderKzt: number;
  insuranceKzt: number;
  dutyKzt: number;
  vatKzt: number;
  feeKzt: number;
  terminalKzt: number;
  queueIdleKzt: number;
  brokerKzt: number;
  lastMileKzt: number;
  customsValueKzt: number;
}

/** Клиентское лицо обещания для расшаренной ссылки: только то, что видит
 * покупатель. Без себестоимости, маржи, курсов и данных поставщика. */
export interface PromiseClientView {
  publicId: string;
  version: number;
  unitNameRu: string;
  pieces: number;
  unitKind: "piece" | "kg";
  clientPrice: number;
  unitLabelRu: string;
  arrivalLowDays: number;
  arrivalHighDays: number;
  includedRu: string[];
  excludedRu: string[];
  createdAtIso: string;
  validUntilIso: string;
  fingerprint: string;
}

export interface InvoiceLine {
  label: string;
  amountKzt: number;
  category:
    | "freight"
    | "terminal"
    | "duty"
    | "vat"
    | "fee"
    | "broker"
    | "lastMile"
    | "queueIdle"
    | "total"
    | "unknown";
}

export interface ParsedInvoice {
  title: string;
  lines: InvoiceLine[];
  totalLineKzt: number | null;
  linesSumKzt: number;
  weightKg: number | null;
}

export type AutopsyFlagCode =
  | "PHANTOM_LINE"
  | "TERMINAL_ABOVE_PROMISED"
  | "WEIGHT_ABOVE_PROMISED"
  | "DUTY_RECOMPUTE_MISMATCH"
  | "VAT_RECOMPUTE_MISMATCH"
  | "TOTAL_NOT_SUM_OF_LINES";

export interface AutopsyFlag {
  code: AutopsyFlagCode;
  textRu: string;
  amountKzt: number;
  lineLabel?: string;
  /** Гипотеза причины — разговор с экспедитором, не обвинение. */
  suggestedCauseRu?: string;
}

export interface AutopsyResult {
  promise: PromiseRecord;
  invoice: ParsedInvoice;
  flags: AutopsyFlag[];
  netShiftedKzt: number;
  dutyGapKzt: number;
  paragraphRu: string;
  table: Array<{
    labelRu: string;
    promisedKzt: number | null;
    cameKzt: number | null;
    diffKzt: number | null;
    phantom: boolean;
  }>;
}

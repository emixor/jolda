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
  chargeableKg: number;
  goodsValue: number;
  currency: CurrencyCode;
  unitPrice?: number;
  incoterm: Incoterm;
  dapPlace?: string;
  originCert: boolean;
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
}

export interface DutyResult {
  dutyKzt: number;
  kind: DutyKind;
  appliedRateNote: string;
  formulaRu: string;
  warnings: DutyWarning[];
}

export interface DutyWarning {
  code: "NO_ORIGIN" | "TARIFF_EXPIRED" | "PHARMA_OUT_OF_SCOPE" | "NO_PREFERENCE_CHINA";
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
  eta: EtaWindow;
  waterfall: WaterfallLine[];
  customsValueKzt: number;
  dutyKzt: number;
  vatKzt: number;
  vatGhostKzt: number;
  feeKzt: number;
  freightKzt: number;
  queueIdleKzt: number;
  totalKzt: number;
  units: number;
  shelfCostPerUnit: number;
  suggestedPrice: number;
  marginOnSuggestedPct: number;
  verdict: Verdict;
  verdictReasonRu: string;
  riskSentenceRu: string;
  warnings: DutyWarning[];
  co2Kg: number;
  isWinner: boolean;
  containerLike: boolean;
}

export interface LandedResult {
  shipment: Shipment;
  catalogRow: CatalogRow;
  quotes: RouteQuote[];
  winnerRouteId: RouteId | null;
  computedAtIso: string;
  asOf: string;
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

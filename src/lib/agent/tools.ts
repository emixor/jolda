/**
 * Реестр инструментов агента Жол: 8 чтения + 3 записи.
 *
 * Философия «supervised agent»: чтение исполняется сразу (внутри хода),
 * запись НИКОГДА не исполняется сразу — buildWritePreview собирает карточку
 * подтверждения (diff + риск + числа «до → после»), а executeAction зовут
 * только после явного «да» человека. Это конструкция, а не политика.
 *
 * Единственный источник цифр — движок (@/engine). Здесь нет ни одной
 * арифметической операции над деньгами: только маппинг и валидация.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { db } from "@/lib/db";
import { chat } from "@/ai/server";
import { searchWeb } from "./websearch";
import { DEMO_USER_KEY, getPoolsWithMembers } from "@/lib/pools-server";
import {
  CATALOG,
  CORRIDORS,
  computeLanded,
  getCatalogRow,
  getStory,
  storyToShipment,
} from "@/engine";
import type { CatalogRow, LandedResult, RouteQuote, Shipment } from "@/engine/types";
import type { Story } from "@/engine/data";
import type { CargoClass } from "@/engine/pool";
import type {
  ActionDiffLine,
  RiskLevel,
  ShipmentPatchResult,
  ToolManifestEntry,
  ToolName,
} from "./types";

/* ─────────────────────────── базовые кирпичи ─────────────────────────── */

/** Ошибка инструмента с русским сообщением — модель увидит её и исправится. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}

/** Вердикты движка по-русски — единая карта для промптов и карточек. */
export const VERDICT_RU: Record<string, string> = {
  SELLS: "ПРОДАЁТСЯ",
  TIGHT: "ВПРИТЫК",
  NO_SELL: "НЕ ПРОДАЁТСЯ",
  BURN: "СГОРИТ",
};

/** Подписи инструментов для таймлайна хода («что делает Жол»). */
export const TOOL_LABELS_RU: Record<ToolName, string> = {
  calculate_landed_cost: "Считаю полку",
  read_document: "Читаю документ",
  list_files: "Смотрю файлы",
  web_search: "Ищу в интернете",
  get_verified_facts: "Сверяюсь с фактами",
  search_hs_code: "Ищу ТН ВЭД",
  query_archive: "Смотрю архив обещаний",
  find_pool: "Ищу попутчиков",
  update_shipment: "Готовлю правку партии",
  opt_in_pool: "Готовлю вступление в пул",
  report_queue: "Готовлю сообщение об очереди",
};

/* ─────────────────────────── манифест (11 шт.) ─────────────────────────── */

export const TOOL_MANIFEST: ToolManifestEntry[] = [
  {
    name: "calculate_landed_cost",
    descriptionRu:
      "Посчитать полку (лендед-кост) по каталогу и всем коридорам — честные цифры движка: полка за единицу, вердикт, победитель",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        description: { type: "string", description: "товар словами, напр. «свитер хлопок»" },
        catalogRowId: { type: "string", description: "id строки каталога, если известен" },
        pieces: { type: "number", description: "партия, единиц" },
        chargeableKg: { type: "number", description: "фактический вес партии, кг" },
        volumeM3: { type: "number", description: "объём партии, м³ (если известен)" },
        goodsValue: { type: "number", description: "стоимость ВСЕЙ партии в валюте currency" },
        currency: { type: "string", enum: ["KZT", "USD", "EUR", "CNY", "UZS"] },
        incoterm: { type: "string", enum: ["EXW", "FCA", "DAP"] },
        origin: { type: "string", enum: ["CN", "UZ"] },
      },
      required: ["pieces", "chargeableKg", "goodsValue"],
    },
  },
  {
    name: "read_document",
    descriptionRu:
      "Задать вопрос по загруженному файлу (счёт, фото упаковки, Excel) — ответ строго по тексту документа",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        fileId: {
          type: "string",
          description:
            "id файла (из вложений хода или list_files); точное имя файла тоже принимается",
        },
        question: { type: "string", description: "что уточнить по документу" },
      },
      required: ["fileId", "question"],
    },
  },
  {
    name: "list_files",
    descriptionRu: "Показать последние загруженные файлы (имя, категория, статус, краткое резюме)",
    readOnly: true,
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "web_search",
    descriptionRu: "Поиск в интернете — курсы, новости границ, ставки; источники с датой",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "поисковый запрос" } },
      required: ["query"],
    },
  },
  {
    name: "get_verified_facts",
    descriptionRu:
      "Проверенные факты с источником и датой (курсы, пошлины, НДС, коридоры) — не «где-то слышал»",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        category: {
          type: "string",
          enum: ["fx", "duty", "vat", "corridor", "fee", "certificate", "note"],
        },
      },
      required: [],
    },
  },
  {
    name: "search_hs_code",
    descriptionRu:
      "Подобрать до трёх позиций ТН ВЭД по описанию товара (детерминированно, по каталогу)",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: { description: { type: "string", description: "товар словами" } },
      required: ["description"],
    },
  },
  {
    name: "query_archive",
    descriptionRu: "Замороженные обещания из архива: полка, цена клиента, итог — история расчётов",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: { limit: { type: "number", description: "сколько последних (1–20)" } },
      required: [],
    },
  },
  {
    name: "find_pool",
    descriptionRu: "Найти пулы консолидации («попутчики») — код, город, окно готовности, м³, участники",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: { origin: { type: "string", enum: ["CN", "UZ"] } },
      required: [],
    },
  },
  {
    name: "update_shipment",
    descriptionRu:
      "Предложить правку полей партии на Столе (маржа, потолок базара, партия, вес, сертификат…). Требует подтверждения человека",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        fields: {
          type: "object",
          description:
            "только эти поля: targetMarginPct, bazaarCeiling, pieces, chargeableKg, goodsValue, unitPrice, volumeM3, incoterm, originCertState, insuranceOn, uzPostId",
          properties: {
            targetMarginPct: { type: "number" },
            bazaarCeiling: { type: ["number", "null"] },
            pieces: { type: "number" },
            chargeableKg: { type: "number" },
            goodsValue: { type: "number" },
            unitPrice: { type: "number" },
            volumeM3: { type: ["number", "null"] },
            incoterm: { type: "string", enum: ["EXW", "FCA", "DAP"] },
            originCertState: { type: "string", enum: ["none", "promised", "verified"] },
            insuranceOn: { type: "boolean" },
            uzPostId: { type: ["string", "null"], enum: ["konysbayeva", "kaplanbek"] },
          },
        },
      },
      required: ["fields"],
    },
  },
  {
    name: "opt_in_pool",
    descriptionRu:
      "Предложить вступление в пул консолидации (м³ и кг возьмём из текущей партии). Требует подтверждения человека",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        poolCode: { type: "string", description: "код пула из find_pool" },
        label: { type: "string", description: "метка на доске (до 40 символов)" },
      },
      required: ["poolCode"],
    },
  },
  {
    name: "report_queue",
    descriptionRu:
      "Предложить сообщение об очереди на посту (часы от человека, DEMO — не телеметрия). Требует подтверждения человека",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        postId: {
          type: "string",
          enum: ["konysbayeva", "kaplanbek", "zhibekzholy", "khorgos", "dostyk"],
        },
        hours: { type: "number", description: "часов в очереди (0–240)" },
        note: { type: "string", description: "заметка (до 200 символов)" },
        reporter: { type: "string", description: "кто сообщает (до 60 символов)" },
      },
      required: ["postId", "hours"],
    },
  },
];

export const READ_TOOL_NAMES: ToolName[] = TOOL_MANIFEST.filter((t) => t.readOnly).map(
  (t) => t.name,
);
export const WRITE_TOOL_NAMES: ToolName[] = TOOL_MANIFEST.filter((t) => !t.readOnly).map(
  (t) => t.name,
);

/* ─────────────────────── валидация: zod → русские слова ─────────────────────── */

/** Zod-ошибки — на русский: модель читает их и исправляет аргументы. */
function parseArgs<T>(schema: z.ZodType<T>, args: Record<string, unknown>, toolRu: string): T {
  const parsed = schema.safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path?.join(".") ?? "?";
    let hint = "неверное значение";
    if (issue?.code === "invalid_type") hint = "неверный тип значения";
    else if (issue?.code === "too_small") hint = "значение слишком маленькое";
    else if (issue?.code === "too_big") hint = "значение слишком большое";
    else if (issue?.code === "invalid_value") hint = "значение вне допустимого списка";
    throw new ToolError(`${toolRu}: поле «${field}» — ${hint}`);
  }
  return parsed.data;
}

function strArg(v: unknown, min: number, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  if (s.length < min) return undefined;
  return s.slice(0, max);
}

/* ─────────────────── подбор каталога: детерминированный скоринг ─────────────────── */

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-zа-яё0-9]+/)
    .filter((t) => t.length >= 4);
}

/** Общий префикс двух слов — русская морфология в профиль: «свитер»/«свитшот». */
function commonPrefixLen(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/**
 * Скоринг строки каталога против токенов описания: точное слово > префикс >
 * вхождение > общий корень (5 букв). Никакой LLM-магии — одинаковый ответ
 * на одинаковый вопрос, «свитер хлопок» каждый раз находит трикотаж.
 */
function scoreCatalogRow(row: CatalogRow, tokens: string[]): number {
  let score = 0;
  const nameWords = row.nameRu
    .toLowerCase()
    .split(/[^a-zа-яё0-9]+/)
    .filter((w) => w.length >= 4);
  for (const token of tokens) {
    for (const kw of row.keywords) {
      const k = kw.toLowerCase();
      if (k === token) score += 6;
      else if (k.startsWith(token) || token.startsWith(k)) score += 5;
      else if (k.includes(token) || token.includes(k)) score += 4;
      else if (token.length >= 5 && k.length >= 5) {
        // общий корень: «свитер» и «свитшот» делят «свит» — это один товарный мир
        const p = commonPrefixLen(k, token);
        if (p >= 5) score += 3;
        else if (p === 4) score += 2;
      }
    }
    for (const nw of nameWords) {
      if (nw === token) score += 2;
      else if (nw.startsWith(token) || token.startsWith(nw)) score += 2;
      else if (nw.includes(token) || token.includes(nw)) score += 1;
      else if (token.length >= 5 && nw.length >= 5 && commonPrefixLen(nw, token) >= 4) {
        score += 1;
      }
    }
  }
  return score;
}

/** Топ-N строк каталога по описанию. Пусто — «не нашёл», вызывающий решает. */
export function matchCatalogRows(description: string, limit = 3): CatalogRow[] {
  const tokens = tokenize(description);
  return CATALOG.map((row) => ({ row, score: scoreCatalogRow(row, tokens) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.row);
}

function winnerQuote(landed: LandedResult): RouteQuote | null {
  return landed.quotes.find((q) => q.isWinner) ?? landed.quotes[0] ?? null;
}

/* ─────────────────────────── инструменты чтения ─────────────────────────── */

/** Контекст хода: инструменты читения видят текущую партию со Стола. */
export interface ReadToolContext {
  shipment?: Shipment;
}

const calcSchema = z.object({
  description: z.string().trim().max(300).optional(),
  catalogRowId: z.string().trim().max(40).optional(),
  pieces: z.number().finite().int().min(1).max(1_000_000),
  chargeableKg: z.number().finite().min(1).max(100_000),
  volumeM3: z.number().finite().min(0.01).max(10_000).nullish(),
  goodsValue: z.number().finite().min(0.01).max(1_000_000_000),
  currency: z.enum(["KZT", "USD", "EUR", "CNY", "UZS"]).optional(),
  incoterm: z.enum(["EXW", "FCA", "DAP"]).optional(),
  origin: z.enum(["CN", "UZ"]).optional(),
});

async function toolCalculateLanded(
  args: Record<string, unknown>,
  ctx?: ReadToolContext,
): Promise<unknown> {
  const a = parseArgs(calcSchema, args, "расчёт полки");

  // Строка каталога: точный id > подбор по описанию. Не нашли — честный отказ.
  let row: CatalogRow | undefined;
  if (a.catalogRowId) {
    row = CATALOG.find((r) => r.id === a.catalogRowId);
    if (!row) throw new ToolError(`строка каталога «${a.catalogRowId}» не найдена`);
  } else if (a.description) {
    row = matchCatalogRows(a.description, 1)[0];
    if (!row) {
      throw new ToolError(
        "не нашёл товар в каталоге — назови точнее (свитер, кефир, плитка…)",
      );
    }
  } else {
    throw new ToolError("нужен description или catalogRowId — иначе каталог не открыть");
  }

  // База — текущая партия со Стола (если есть), иначе фикстура истории по умолчанию:
  // потолок, маржа и сертификат наследуются, а не выдумываются.
  const base: Shipment = ctx?.shipment
    ? { ...ctx.shipment }
    : storyToShipment(FALLBACK_STORY);

  const shipment: Shipment = {
    ...base,
    storyId: ctx?.shipment ? ctx.shipment.storyId : undefined,
    description: a.description?.trim() || base.description,
    origin: a.origin ?? row.originDefault,
    catalogRowId: row.id,
    pieces: a.pieces,
    chargeableKg: a.chargeableKg,
    volumeM3: a.volumeM3 ?? null,
    goodsValue: a.goodsValue,
    currency: a.currency ?? base.currency,
    unitPrice: undefined,
    incoterm: a.incoterm ?? base.incoterm,
  };

  const landed = computeLanded(shipment);
  const winner = winnerQuote(landed);
  return {
    catalogRow: { id: row.id, nameRu: row.nameRu, tnved: row.tnved },
    winnerRouteId: landed.winnerRouteId,
    shelfCostPerUnit: winner?.shelfCostPerUnit ?? null,
    suggestedPrice: winner?.suggestedPrice ?? null,
    verdict: winner?.verdict ?? null,
    verdictRu: winner ? VERDICT_RU[winner.verdict] : null,
    verdictReasonRu: winner?.verdictReasonRu ?? null,
    vatGhostKzt: winner?.vatGhostKzt ?? null,
    routes: landed.quotes.map((q) => ({
      routeId: q.routeId,
      shelfCostPerUnit: q.shelfCostPerUnit,
      verdict: q.verdict,
      verdictRu: VERDICT_RU[q.verdict],
      etaDays: `${q.eta.p10Days}–${q.eta.p90Days}`,
      isWinner: q.isWinner,
    })),
    noteRu: "Цифры посчитал движок JOLDA по каталогу и текущим допущениям.",
  };
}

/**
 * Фикстура-страховка для расчёта без контекста Стола: дефолтная история
 * «худи из Иу». Она есть в stories.json всегда, но типы не врут и без неё.
 */
const FALLBACK_STORY: Story =
  getStory("hoodies") ?? {
    id: "hoodies",
    chip: "",
    chipKz: "",
    title: "",
    default: true,
    message: "",
    fixture: {
      description: "худи флисовое",
      origin: "CN",
      catalogRowId: "hoodie",
      pieces: 200,
      chargeableKg: 180,
      goodsValue: 9000,
      currency: "CNY",
      incoterm: "EXW",
      originCertState: "none",
      insuranceOn: false,
      bazaarCeiling: 7100,
      targetMarginPct: 25,
    },
    teaching: "",
  };

async function toolReadDocument(args: Record<string, unknown>): Promise<unknown> {
  const fileId = strArg(args.fileId, 1, 200);
  const question = strArg(args.question, 1, 1000);
  if (!fileId || !question) {
    throw new ToolError("чтение документа: нужны fileId и question");
  }
  // Модель любит подставить имя файла вместо id — это не ошибка модели,
  // а наша задача подставить плечо: ищем по id, потом по точному имени.
  const file =
    (await db.uploadFile.findUnique({ where: { id: fileId } })) ??
    (await db.uploadFile.findFirst({
      where: { filename: { equals: fileId } },
      orderBy: { createdAt: "desc" },
    }));
  if (
    !file ||
    file.status === "failed" ||
    !file.extractedText ||
    file.extractedText.trim().length === 0
  ) {
    throw new ToolError("файл не читается");
  }
  const docText = file.extractedText.slice(0, 8000);
  const answer = await chat(
    [
      {
        role: "system",
        content:
          "Отвечай ТОЛЬКО по тексту документа. Цифры — только из текста. Нет данных — так и скажи.",
      },
      {
        role: "user",
        content: `Документ «${file.filename}»:\n${docText}\n\nВопрос: ${question}`,
      },
    ],
    { timeoutMs: 30_000 },
  );
  if (answer && answer.trim().length > 0) {
    return { fileId, filename: file.filename, question, answer: answer.trim().slice(0, 2000) };
  }
  // Модель молчит — отдаём начало текста как честный фолбэк.
  return {
    fileId,
    filename: file.filename,
    question,
    answer: docText.slice(0, 800),
    fallback: true,
  };
}

async function toolListFiles(): Promise<unknown> {
  const rows = await db.uploadFile.findMany({ orderBy: { createdAt: "desc" }, take: 20 });
  return {
    count: rows.length,
    files: rows.map((r) => ({
      id: r.id,
      filename: r.filename,
      category: r.category,
      status: r.status,
      summaryRu: r.summaryRu,
    })),
  };
}

async function toolWebSearch(args: Record<string, unknown>): Promise<unknown> {
  const query = strArg(args.query, 2, 300);
  if (!query) throw new ToolError("поиск: нужен query");
  const outcome = await searchWeb(query);
  if (!outcome) throw new ToolError("поиск недоступен — ответь без него или попробуй позже");
  return { query, results: outcome.results, text: outcome.text };
}

/* ── проверенные факты: БД → файл-фолбэк → честный отказ ── */

interface FactRow {
  key: string;
  category: string;
  countryCode?: string | null;
  labelRu: string;
  value: string;
  unit?: string | null;
  sourceName: string;
  sourceUrl: string;
  asOf: string;
  noteRu?: string | null;
}

/** Путь к файлу фактов injectable через env — тесты подменяют, не трогая data/. */
function factsFilePath(): string {
  const custom = process.env.JOLDA_FACTS_FILE;
  if (custom && custom.trim().length > 0) return path.resolve(custom);
  return path.resolve(process.cwd(), "src/data/verified-facts.json");
}

async function readFactsFile(): Promise<FactRow[] | null> {
  try {
    const raw = await readFile(factsFilePath(), "utf8");
    const parsed = JSON.parse(raw) as { facts?: unknown };
    if (!parsed || !Array.isArray(parsed.facts)) return null;
    const rows: FactRow[] = [];
    for (const f of parsed.facts) {
      if (!f || typeof f !== "object") continue;
      const r = f as Partial<FactRow>;
      if (
        typeof r.key !== "string" ||
        typeof r.category !== "string" ||
        typeof r.labelRu !== "string" ||
        typeof r.value !== "string" ||
        typeof r.sourceName !== "string" ||
        typeof r.asOf === "string"
      ) {
        rows.push({
          key: r.key ?? "",
          category: r.category ?? "note",
          countryCode: r.countryCode ?? null,
          labelRu: r.labelRu ?? "",
          value: r.value ?? "",
          unit: r.unit ?? null,
          sourceName: r.sourceName ?? "",
          sourceUrl: typeof r.sourceUrl === "string" ? r.sourceUrl : "",
          asOf: (r.asOf as string) ?? "",
          noteRu: r.noteRu ?? null,
        });
      }
    }
    return rows;
  } catch {
    return null;
  }
}

async function toolVerifiedFacts(args: Record<string, unknown>): Promise<unknown> {
  const category =
    typeof args.category === "string" && args.category.trim().length > 0
      ? args.category.trim().slice(0, 20)
      : undefined;

  const emptyByCategory = {
    source: "db" as const,
    count: 0,
    facts: [],
    lines: [],
    noteRu: "по этой категории фактов пока нет",
  };

  // Первый источник — БД. Есть строки по категории — отдаём их.
  const dbRows = await db.referenceFact.findMany({
    ...(category ? { where: { category } } : {}),
    orderBy: { asOf: "desc" },
    take: 40,
  });
  if (dbRows.length > 0) {
    const facts = dbRows.map(toFactRow);
    return { source: "db", count: facts.length, facts, lines: factLines(facts) };
  }

  // По категории пусто. Если БД вообще жива (есть хоть что-то) — честный
  // пустой ответ, а не «факты не загружены»: они загружены, просто не об этом.
  const anyRow = await db.referenceFact.findFirst();
  if (anyRow) return emptyByCategory;

  // База пуста целиком — читаем бандл (его готовит соседний агент).
  const fileFacts = await readFactsFile();
  if (!fileFacts || fileFacts.length === 0) {
    throw new ToolError("факты ещё не загружены");
  }
  const filtered = category ? fileFacts.filter((f) => f.category === category) : fileFacts;
  if (filtered.length === 0) {
    return { ...emptyByCategory, source: "file", noteRu: "по этой категории фактов пока нет" };
  }
  const facts = filtered.slice(0, 40);
  return { source: "file", count: facts.length, facts, lines: factLines(facts) };
}

function toFactRow(r: {
  key: string;
  category: string;
  countryCode: string | null;
  labelRu: string;
  value: string;
  unit: string | null;
  sourceName: string;
  sourceUrl: string;
  asOf: string;
  noteRu: string | null;
}): FactRow {
  return {
    key: r.key,
    category: r.category,
    countryCode: r.countryCode,
    labelRu: r.labelRu,
    value: r.value,
    unit: r.unit,
    sourceName: r.sourceName,
    sourceUrl: r.sourceUrl,
    asOf: r.asOf,
    noteRu: r.noteRu,
  };
}

function factLines(facts: FactRow[]): string[] {
  return facts.map(
    (f) => `«${f.labelRu}»: ${f.value}${f.unit ?? ""} — источник: ${f.sourceName}, проверено ${f.asOf}`,
  );
}

async function toolSearchHsCode(args: Record<string, unknown>): Promise<unknown> {
  const description = strArg(args.description, 3, 300);
  if (!description) throw new ToolError("подбор ТН ВЭД: нужен description");
  const top = matchCatalogRows(description, 3);
  if (top.length === 0) {
    throw new ToolError("не нашёл товар в каталоге — назови точнее (свитер, кефир, плитка…)");
  }
  return {
    description,
    top: top.map((row) => ({
      id: row.id,
      nameRu: row.nameRu,
      tnved: row.tnved,
      duty: {
        kind: row.duty.kind,
        adValoremPct: row.duty.adValoremPct ?? null,
        specificEurPerKg: row.duty.specificEurPerKg ?? null,
      },
      vatRatePct: row.vatRatePct,
    })),
    noteRu: "Классификация предварительная — итоговый код подтверждает брокер по образцу и составу.",
  };
}

async function toolQueryArchive(args: Record<string, unknown>): Promise<unknown> {
  const limitRaw = typeof args.limit === "number" ? args.limit : 5;
  const limit = Number.isInteger(limitRaw) && limitRaw >= 1 && limitRaw <= 20 ? limitRaw : 5;
  const rows = await db.promiseRecord.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return {
    count: rows.length,
    promises: rows.map((r) => ({
      publicId: r.publicId,
      version: r.version,
      routeId: r.routeId,
      shelfKzt: r.shelfKzt,
      clientPriceKzt: r.clientPriceKzt,
      totalKzt: r.totalKzt,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

async function toolFindPool(args: Record<string, unknown>): Promise<unknown> {
  const origin =
    args.origin === "CN" || args.origin === "UZ" ? (args.origin as string) : undefined;
  const all = await getPoolsWithMembers();
  const filtered = origin ? all.filter((x) => x.pool.origin === origin) : all;
  const round2 = (v: number) => Math.round(v * 100) / 100;
  return {
    count: filtered.length,
    pools: filtered.map(({ pool, members }) => ({
      code: pool.code,
      origin: pool.origin,
      cityRu: pool.cityRu,
      routeId: pool.routeId,
      readyWindowDays: pool.readyWindowDays,
      memberCount: members.length,
      totalCbm: round2(members.reduce((s, m) => s + m.cbm, 0)),
    })),
  };
}

/**
 * Единая точка исполнения инструментов ЧТЕНИЯ. Кидает ToolError с русским
 * сообщением — цикл агента превращает его в событие ошибки и корректирующее
 * сообщение модели. Никогда не возвращает «успех с ошибкой внутри».
 */
export async function runReadTool(
  name: string,
  args: Record<string, unknown>,
  ctx?: ReadToolContext,
): Promise<unknown> {
  switch (name) {
    case "calculate_landed_cost":
      return toolCalculateLanded(args, ctx);
    case "read_document":
      return toolReadDocument(args);
    case "list_files":
      return toolListFiles();
    case "web_search":
      return toolWebSearch(args);
    case "get_verified_facts":
      return toolVerifiedFacts(args);
    case "search_hs_code":
      return toolSearchHsCode(args);
    case "query_archive":
      return toolQueryArchive(args);
    case "find_pool":
      return toolFindPool(args);
    default:
      throw new ToolError(`неизвестный инструмент «${name}»`);
  }
}

/* ───────────────────── инструменты записи: превью (не исполнение) ───────────────────── */

export interface WritePreview {
  titleRu: string;
  descriptionRu: string;
  riskLevel: RiskLevel;
  diff: ActionDiffLine[];
  /** Числа «до → после» (полка, вердикт), если партия была в запросе. */
  headlineRu?: string;
  /** Снимок партии на момент запроса — исполнитель пересчитает «после» честно. */
  shipmentSnapshot?: Shipment;
  /** Для opt_in_pool: производные м³/кг/класс/дата готовности из партии. */
  memberSpec?: {
    label: string;
    cbm: number;
    kg: number;
    cargoClass: CargoClass;
    readyDateIso: string;
  };
}

/* ── whitelist полей update_shipment: строго эти и никакие другие ── */

type UpdatePatch = Partial<
  Pick<
    Shipment,
    | "targetMarginPct"
    | "bazaarCeiling"
    | "pieces"
    | "chargeableKg"
    | "goodsValue"
    | "unitPrice"
    | "volumeM3"
    | "incoterm"
    | "originCertState"
    | "insuranceOn"
    | "uzPostId"
  >
>;

interface FieldSpec {
  key: keyof UpdatePatch;
  labelRu: string;
  validate: (v: unknown) => unknown;
  display: (v: unknown) => string;
  from: (s: Shipment) => string;
}

function num(v: unknown, labelRu: string, min: number, max: number, integer = false): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new ToolError(`${labelRu} — нужно число`);
  }
  if (v < min || v > max) {
    throw new ToolError(`${labelRu} — вне диапазона ${min}–${max}`);
  }
  return integer ? Math.round(v) : v;
}

const CERT_RU: Record<string, string> = {
  none: "нет",
  promised: "обещан поставщиком (0% не даёт)",
  verified: "проверен (даёт 0%)",
};

const POST_RU: Record<string, string> = {
  konysbayeva: "Б. Конысбаева",
  kaplanbek: "Капланбек",
};

const UPDATE_FIELDS: FieldSpec[] = [
  {
    key: "targetMarginPct",
    labelRu: "Маржа, %",
    validate: (v) => num(v, "Маржа, %", 0, 90),
    display: (v) => String(v),
    from: (s) => String(s.targetMarginPct),
  },
  {
    key: "bazaarCeiling",
    labelRu: "Потолок базара, ₸",
    validate: (v) => (v === null ? null : num(v, "Потолок базара", 0, 100_000_000)),
    display: (v) => (v === null ? "не задан" : String(v)),
    from: (s) => (s.bazaarCeiling == null ? "не задан" : String(s.bazaarCeiling)),
  },
  {
    key: "pieces",
    labelRu: "Партия, ед",
    validate: (v) => num(v, "Партия", 1, 100_000, true),
    display: (v) => String(v),
    from: (s) => String(s.pieces),
  },
  {
    key: "chargeableKg",
    labelRu: "Вес, кг",
    validate: (v) => num(v, "Вес", 1, 100_000),
    display: (v) => String(v),
    from: (s) => String(s.chargeableKg),
  },
  {
    key: "goodsValue",
    labelRu: "Стоимость товара",
    validate: (v) => num(v, "Стоимость товара", 0.01, 1_000_000_000),
    display: (v) => String(v),
    from: (s) => `${s.goodsValue} ${s.currency}`,
  },
  {
    key: "unitPrice",
    labelRu: "Цена за единицу",
    validate: (v) => num(v, "Цена за единицу", 0, 1_000_000_000),
    display: (v) => String(v),
    from: (s) => (s.unitPrice == null ? "—" : String(s.unitPrice)),
  },
  {
    key: "volumeM3",
    labelRu: "Объём, м³",
    validate: (v) => (v === null ? null : num(v, "Объём", 0.01, 10_000)),
    display: (v) => (v === null ? "не задан" : String(v)),
    from: (s) => (s.volumeM3 == null ? "не задан" : String(s.volumeM3)),
  },
  {
    key: "incoterm",
    labelRu: "Инкотерм",
    validate: (v) => {
      if (v !== "EXW" && v !== "FCA" && v !== "DAP") {
        throw new ToolError("Инкотерм — допустимо EXW, FCA или DAP");
      }
      return v;
    },
    display: (v) => String(v),
    from: (s) => s.incoterm,
  },
  {
    key: "originCertState",
    labelRu: "Сертификат происхождения",
    validate: (v) => {
      if (v !== "none" && v !== "promised" && v !== "verified") {
        throw new ToolError("Сертификат — допустимо none, promised или verified");
      }
      return v;
    },
    display: (v) => CERT_RU[String(v)] ?? String(v),
    from: (s) => CERT_RU[s.originCertState] ?? s.originCertState,
  },
  {
    key: "insuranceOn",
    labelRu: "Страховка",
    validate: (v) => {
      if (typeof v !== "boolean") throw new ToolError("Страховка — нужно true или false");
      return v;
    },
    display: (v) => (v ? "включена" : "выключена"),
    from: (s) => (s.insuranceOn ? "включена" : "выключена"),
  },
  {
    key: "uzPostId",
    labelRu: "Пост на границе",
    validate: (v) => {
      if (v === null) return null;
      if (v !== "konysbayeva" && v !== "kaplanbek") {
        throw new ToolError("Пост на границе — допустимо konysbayeva, kaplanbek или null");
      }
      return v;
    },
    display: (v) => (v === null ? "по умолчанию" : (POST_RU[String(v)] ?? String(v))),
    from: (s) => (s.uzPostId == null ? "по умолчанию" : (POST_RU[s.uzPostId] ?? s.uzPostId)),
  },
];

const UPDATE_ALLOWED = UPDATE_FIELDS.map((f) => f.key) as string[];

/** Валидация полей правки: whitelist + диапазоны. Общая для превью и исполнения. */
function validateUpdateFields(fields: unknown): { patch: UpdatePatch; diffBase: FieldSpec[] } {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
    throw new ToolError("правка партии: нужен объект fields");
  }
  const input = fields as Record<string, unknown>;
  const unknownKeys = Object.keys(input).filter((k) => !UPDATE_ALLOWED.includes(k));
  if (unknownKeys.length > 0) {
    throw new ToolError(
      `неизвестное поле: ${unknownKeys.join(", ")}. Доступны: ${UPDATE_ALLOWED.join(", ")}`,
    );
  }
  if (Object.keys(input).length === 0) {
    throw new ToolError("правка пуста — укажи хотя бы одно поле");
  }
  const patch: Record<string, unknown> = {};
  const used: FieldSpec[] = [];
  for (const spec of UPDATE_FIELDS) {
    if (!(spec.key in input)) continue;
    patch[spec.key] = spec.validate(input[spec.key]);
    used.push(spec);
  }
  return { patch: patch as UpdatePatch, diffBase: used };
}

function buildUpdateShipmentPreview(
  args: Record<string, unknown>,
  shipment: Shipment | undefined,
): WritePreview {
  const { patch, diffBase } = validateUpdateFields(args.fields);
  const diff: ActionDiffLine[] = diffBase.map((spec) => ({
    field: String(spec.key),
    labelRu: spec.labelRu,
    from: shipment ? spec.from(shipment) : "—",
    to: spec.display(patch[spec.key]),
  }));

  let headlineRu: string | undefined;
  if (shipment) {
    try {
      const before = winnerQuote(computeLanded(shipment));
      const after = winnerQuote(computeLanded({ ...shipment, ...patch } as Shipment));
      if (before && after) {
        headlineRu = `Полка победителя: ${before.shelfCostPerUnit} ₸ → ${after.shelfCostPerUnit} ₸ за единицу, вердикт «${VERDICT_RU[after.verdict]}»`;
      }
    } catch {
      // Движок не собрался (экзотическая партия) — карточка честна и без чисел.
    }
  }

  return {
    titleRu: "Правка партии на Столе",
    descriptionRu:
      "Жол предлагает изменить поля партии. Правка коснётся вашего расчёта только после подтверждения.",
    riskLevel: "medium",
    diff,
    ...(headlineRu ? { headlineRu } : {}),
    ...(shipment ? { shipmentSnapshot: { ...shipment } } : {}),
  };
}

async function buildOptInPoolPreview(
  args: Record<string, unknown>,
  shipment: Shipment | undefined,
): Promise<WritePreview> {
  const poolCode = strArg(args.poolCode, 3, 40);
  if (!poolCode) throw new ToolError("вступление в пул: нужен poolCode");
  const label = (strArg(args.label, 1, 40) || "Жол (через агента)").slice(0, 40);
  const pool = await db.pool.findUnique({ where: { code: poolCode } });
  if (!pool) {
    throw new ToolError(`пул «${poolCode}» не найден — посмотри коды через find_pool`);
  }

  // М³/кг наследуем из партии со Стола — агент не выдумывает габариты.
  const cbm = shipment?.volumeM3 && shipment.volumeM3 > 0 ? shipment.volumeM3 : 1;
  const kg = shipment?.chargeableKg && shipment.chargeableKg > 0 ? shipment.chargeableKg : 100;
  let cargoClass: CargoClass = "textile";
  if (shipment) {
    try {
      cargoClass = getCatalogRow(shipment.catalogRowId).delayClass as CargoClass;
    } catch {
      cargoClass = "textile";
    }
  }
  const readyDateIso = new Date().toISOString().slice(0, 10);

  return {
    titleRu: "Вступление в пул",
    descriptionRu:
      "Жол предлагает вступить в пул консолидации — контейнер делят м³-долями с другими импортёрами.",
    riskLevel: "low",
    diff: [
      {
        field: "pool",
        labelRu: "Пул",
        from: "—",
        to: `${pool.code} — ${pool.cityRu} (${pool.origin})`,
      },
      { field: "label", labelRu: "Метка", from: "—", to: label },
    ],
    ...(shipment ? { shipmentSnapshot: { ...shipment } } : {}),
    memberSpec: { label, cbm, kg, cargoClass, readyDateIso },
  };
}

function buildReportQueuePreview(args: Record<string, unknown>): WritePreview {
  const postId = strArg(args.postId, 3, 20);
  const POSTS = ["konysbayeva", "kaplanbek", "zhibekzholy", "khorgos", "dostyk"];
  if (!postId || !POSTS.includes(postId)) {
    throw new ToolError(`пост: допустимо ${POSTS.join(", ")}`);
  }
  const hoursRaw = args.hours;
  if (
    typeof hoursRaw !== "number" ||
    !Number.isFinite(hoursRaw) ||
    !Number.isInteger(hoursRaw) ||
    hoursRaw < 0 ||
    hoursRaw > 240
  ) {
    throw new ToolError("часы в очереди — целое число 0–240");
  }
  const note = strArg(args.note, 1, 200);
  const reporter = (strArg(args.reporter, 1, 60) || "Жол (агент)").slice(0, 60);
  const post = CORRIDORS.posts.find((p) => p.id === postId);
  const postLabel = post ? `${post.name}` : postId;

  return {
    titleRu: "Сообщение об очереди",
    descriptionRu:
      "Жол предлагает записать сообщение об очереди на посту. DEMO-данные от людей, не телеметрия.",
    riskLevel: "low",
    diff: [
      { field: "postId", labelRu: "Пост", from: "—", to: postLabel },
      { field: "hours", labelRu: "Часов в очереди", from: "—", to: String(hoursRaw) },
      { field: "note", labelRu: "Заметка", from: "—", to: note ?? "—" },
      { field: "reporter", labelRu: "Кто сообщил", from: "—", to: reporter },
    ],
  };
}

/**
 * Превью инструмента записи: НИКАКОГО исполнения. Только diff, риск и числа
 * «до → после» от движка. Кидает ToolError с русским пояснением — цикл
 * покажет ошибку модели и продолжит разговор.
 */
export async function buildWritePreview(
  toolName: string,
  args: Record<string, unknown>,
  shipment: Shipment | undefined,
): Promise<WritePreview> {
  switch (toolName) {
    case "update_shipment":
      return buildUpdateShipmentPreview(args, shipment);
    case "opt_in_pool":
      return buildOptInPoolPreview(args, shipment);
    case "report_queue":
      return buildReportQueuePreview(args);
    default:
      throw new ToolError(`неизвестный инструмент записи «${toolName}»`);
  }
}

/* ───────────────────── исполнение записи (только после «да») ───────────────────── */

export interface ExecutedAction {
  summaryRu: string;
  patchResult?: ShipmentPatchResult;
  headlineRu?: string;
  [key: string]: unknown;
}

function safeParseJson(text: string | null | undefined): Record<string, unknown> {
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Исполнение подтверждённого действия. Вызывается ТОЛЬКО из пути approve
 * (маршруты /api/agent/actions/[id] и /api/agent/chat с actionResponse).
 *
 * update_shipment — патч для клиента + пересчёт «после» движком по снимку
 * партии из превью (сервер не хранит Стол: источник правды — клиентский стор).
 * opt_in_pool — строка PoolMember в стиле /api/pools (userKey демо-ключа).
 * report_queue — строка QueueReport в стиле /api/reports.
 */
export async function executeAction(action: {
  toolName: string;
  argsJson: string;
  previewJson: string | null;
}): Promise<ExecutedAction> {
  const args = safeParseJson(action.argsJson);
  const preview = safeParseJson(action.previewJson);

  switch (action.toolName) {
    case "update_shipment": {
      // Повторная валидация на пути approve: whitelist тот же, что в превью.
      const { patch } = validateUpdateFields(args.fields);
      const snapshot = preview.shipmentSnapshot as Shipment | undefined;
      let patchResult: ShipmentPatchResult = { patch: patch as Partial<Shipment> };
      if (snapshot && typeof snapshot === "object" && typeof snapshot.pieces === "number") {
        try {
          const after = winnerQuote(computeLanded({ ...snapshot, ...patch } as Shipment));
          if (after) {
            patchResult = {
              patch: patch as Partial<Shipment>,
              shelfAfterKzt: after.shelfCostPerUnit,
              verdictAfter: after.verdict,
            };
          }
        } catch {
          // Без «после» патч всё равно честен — клиент пересчитает сам.
        }
      }
      const headline =
        typeof preview.headlineRu === "string" ? preview.headlineRu : undefined;
      // Человек читает «Маржа, %», а не «targetMarginPct»: внутренние имена
      // полей — язык сервера, в интерфейсе им делать нечего.
      const keyToRu = new Map(UPDATE_FIELDS.map((f) => [f.key, f.labelRu]));
      const humanFields = Object.keys(patch)
        .map((k) => keyToRu.get(k) ?? k)
        .join(", ");
      return {
        summaryRu: `Применены поля: ${humanFields}`,
        patchResult,
        ...(headline ? { headlineRu: headline } : {}),
      };
    }

    case "opt_in_pool": {
      const poolCode = typeof args.poolCode === "string" ? args.poolCode : "";
      const pool = await db.pool.findUnique({ where: { code: poolCode } });
      if (!pool) throw new ToolError(`пул «${poolCode}» не найден`);
      const existing = await db.poolMember.findFirst({
        where: { poolId: pool.id, userKey: DEMO_USER_KEY },
      });
      if (existing) {
        return { summaryRu: `Вы уже в пуле ${poolCode}`, alreadyMember: true, memberId: existing.id };
      }
      const spec = preview.memberSpec as WritePreview["memberSpec"] | undefined;
      const label = typeof spec?.label === "string" ? spec.label : "Жол (через агента)";
      const cbm = typeof spec?.cbm === "number" && spec.cbm > 0 ? spec.cbm : 1;
      const kg = typeof spec?.kg === "number" && spec.kg > 0 ? spec.kg : 100;
      const cargoClass =
        spec?.cargoClass === "produce" ||
        spec?.cargoClass === "textile" ||
        spec?.cargoClass === "home" ||
        spec?.cargoClass === "electronics" ||
        spec?.cargoClass === "construction"
          ? spec.cargoClass
          : "textile";
      const readyDateIso =
        typeof spec?.readyDateIso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(spec.readyDateIso)
          ? spec.readyDateIso
          : new Date().toISOString().slice(0, 10);
      const member = await db.poolMember.create({
        data: {
          poolId: pool.id,
          label,
          cbm,
          kg,
          cargoClass,
          readyDateIso,
          optIn: true,
          userKey: DEMO_USER_KEY,
        },
      });
      return {
        summaryRu: `Вступили в пул ${poolCode} (${pool.cityRu})`,
        memberId: member.id,
        poolCode,
        member: { label, cbm, kg, cargoClass, readyDateIso, optIn: true },
      };
    }

    case "report_queue": {
      const POSTS = ["konysbayeva", "kaplanbek", "zhibekzholy", "khorgos", "dostyk"];
      const postId = typeof args.postId === "string" && POSTS.includes(args.postId) ? args.postId : "";
      if (!postId) throw new ToolError("пост очереди не распознан");
      const hoursRaw = args.hours;
      if (typeof hoursRaw !== "number" || !Number.isFinite(hoursRaw)) {
        throw new ToolError("часы очереди не распознаны");
      }
      const hours = Math.max(0, Math.min(240, Math.round(hoursRaw)));
      const reporter =
        typeof args.reporter === "string" && args.reporter.trim()
          ? args.reporter.trim().slice(0, 60)
          : "Жол (агент)";
      const note =
        typeof args.note === "string" && args.note.trim() ? args.note.trim().slice(0, 200) : null;
      const row = await db.queueReport.create({
        data: { postId, hours, reporter, note, demo: true },
      });
      return {
        summaryRu: `Записали очередь: ${hours} ч на посту ${postId}`,
        reportId: row.id,
        postId,
        hours,
      };
    }

    default:
      throw new ToolError(`неизвестный инструмент записи «${action.toolName}»`);
  }
}

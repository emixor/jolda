/**
 * Чистая логика документных поверхностей (src/lib/docs-client.ts):
 * файл → текст счёта, группировка/свёртка фактов, строка факта, вопрос Жолу,
 * безопасный выборка черновика из ответа модели, сортировка библиотеки.
 *
 * Без React и без сети: только чистые функции и их края — пустые списки,
 * неизвестные категории, null-заметки, отсутствующие единицы, битые даты,
 * перевёрнутый ответ модели.
 */
import { describe, expect, test } from "bun:test";
import {
  DOCS_FACT_CATEGORY_ORDER,
  askEventPayload,
  collapseFacts,
  draftFromExtractResponse,
  factCategoryLabel,
  factRowLine,
  formatDateRu,
  groupFacts,
  invoiceTextFromUpload,
  sortFilesForLibrary,
  textForExtract,
} from "@/lib/docs-client";
import type { FileDTO, FileDetailDTO, FileStatus } from "@/lib/files/types";
import type { VerifiedFact } from "@/lib/facts";
import { getDocsCopy } from "@/copy/docs";
import { CATALOG } from "@/engine/data";

/* ---------- Фабрики ---------- */

function makeFile(overrides: Partial<FileDTO> = {}): FileDTO {
  return {
    id: "f1",
    filename: "schet-42.txt",
    mimeType: "text/plain",
    category: "text",
    sizeBytes: 1234,
    status: "ready",
    summaryRu: null,
    pages: null,
    error: null,
    createdAt: "2026-11-13T10:00:00.000Z",
    ...overrides,
  };
}

function makeDetail(
  status: FileStatus,
  extractedText: string | null,
  overrides: Partial<FileDetailDTO> = {},
): FileDetailDTO {
  return { ...makeFile({ status, ...overrides }), extractedText };
}

function makeFact(category: string, key: string, overrides: Partial<VerifiedFact> = {}): VerifiedFact {
  return {
    key,
    category: category as VerifiedFact["category"],
    countryCode: "KZ",
    labelRu: `Метка ${key}`,
    value: "443.62",
    unit: "₸ за $1",
    sourceName: "Нацбанк РК",
    sourceUrl: "https://nationalbank.kz/",
    asOf: "2026-11-13",
    noteRu: "Заметка",
    ...overrides,
  };
}

/* ---------- Вскрытие: файл → текст ---------- */

describe("invoiceTextFromUpload", () => {
  test("готовый файл отдаёт текст как есть", () => {
    const r = invoiceTextFromUpload(makeDetail("ready", "СЧЁТ №42\nИтого: 100 000 ₸"));
    expect(r.ok).toBe(true);
    expect(r.reason).toBeUndefined();
    expect(r.text).toBe("СЧЁТ №42\nИтого: 100 000 ₸");
  });

  test("пустой extractedText — причина empty", () => {
    const r = invoiceTextFromUpload(makeDetail("ready", null));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("empty");
    expect(r.text).toBe("");
  });

  test("текст из одних пробелов — тоже empty, не «готово»", () => {
    const r = invoiceTextFromUpload(makeDetail("ready", "   \n\t  "));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("empty");
  });

  test("статус failed — причина failed, даже если текст есть", () => {
    const r = invoiceTextFromUpload(makeDetail("failed", "что-то успело"));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("failed");
  });

  test("extracting с текстом — ок: сервер синхронный, статус мог не догнать", () => {
    const r = invoiceTextFromUpload(makeDetail("extracting", "текст есть"));
    expect(r.ok).toBe(true);
    expect(r.text).toBe("текст есть");
  });

  test("пустая строка вместо текста — empty, не бросает", () => {
    const r = invoiceTextFromUpload(makeDetail("stored", ""));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("empty");
  });
});

/* ---------- Факты: группировка, свёртка, строка ---------- */

describe("groupFacts", () => {
  test("канонический порядок: fx, vat, duty, corridor, fee, certificate, note", () => {
    const input = [
      makeFact("note", "n1"),
      makeFact("fee", "fe1"),
      makeFact("corridor", "c1"),
      makeFact("duty", "d1"),
      makeFact("vat", "v1"),
      makeFact("fx", "x1"),
      makeFact("certificate", "ce1"),
    ];
    expect(groupFacts(input).map((g) => g.category)).toEqual(DOCS_FACT_CATEGORY_ORDER);
    expect(DOCS_FACT_CATEGORY_ORDER).toEqual(["fx", "vat", "duty", "corridor", "fee", "certificate", "note"]);
  });

  test("неизвестные категории — в конце, по алфавиту", () => {
    const input = [
      makeFact("zeta", "z"),
      makeFact("fx", "x"),
      makeFact("alpha", "a"),
      makeFact("middle", "m"),
    ];
    const cats = groupFacts(input).map((g) => g.category);
    expect(cats).toEqual(["fx", "alpha", "middle", "zeta"]);
  });

  test("пустой список — пустой результат", () => {
    expect(groupFacts([])).toEqual([]);
  });

  test("порядок внутри категории сохраняется как пришёл", () => {
    const input = [
      makeFact("fx", "fx-c"),
      makeFact("fx", "fx-a"),
      makeFact("fx", "fx-b"),
    ];
    expect(groupFacts(input)[0].facts.map((f) => f.key)).toEqual(["fx-c", "fx-a", "fx-b"]);
  });

  test("категория без фактов не даёт пустую группу", () => {
    expect(groupFacts([makeFact("duty", "d1")]).map((g) => g.category)).toEqual(["duty"]);
  });
});

describe("collapseFacts", () => {
  const five = [1, 2, 3, 4, 5];
  test("по умолчанию 3 видимых, остаток в счётчик", () => {
    const r = collapseFacts(five);
    expect(r.visible).toEqual([1, 2, 3]);
    expect(r.hiddenCount).toBe(2);
  });

  test("меньше максимума — все видны, счётчик ноль", () => {
    const r = collapseFacts([1, 2]);
    expect(r.visible).toEqual([1, 2]);
    expect(r.hiddenCount).toBe(0);
  });

  test("ровно максимум — счётчик ноль", () => {
    const r = collapseFacts([1, 2, 3]);
    expect(r.hiddenCount).toBe(0);
  });

  test("max=0 — все скрыты", () => {
    const r = collapseFacts(five, 0);
    expect(r.visible).toEqual([]);
    expect(r.hiddenCount).toBe(5);
  });

  test("пустой список — пусто и ноль", () => {
    const r = collapseFacts([]);
    expect(r.visible).toEqual([]);
    expect(r.hiddenCount).toBe(0);
  });

  test("свёртка фактов реестра: corridor из 12 — 3 видимых, 9 скрытых", () => {
    const corridor = Array.from({ length: 12 }, (_, i) => makeFact("corridor", `c${i}`));
    const r = collapseFacts(groupFacts(corridor)[0].facts);
    expect(r.visible.length).toBe(3);
    expect(r.hiddenCount).toBe(9);
  });
});

describe("factRowLine", () => {
  test("полная строка: метка, значение с единицей, источник, дата", () => {
    const line = factRowLine(makeFact("fx", "fx.usd-kzt", { labelRu: "Курс USD/KZT (НБК)" }));
    expect(line).toBe("Курс USD/KZT (НБК): 443.62 ₸ за $1 — Нацбанк РК, 2026-11-13");
  });

  test("без единицы — без двойного пробела", () => {
    const line = factRowLine(makeFact("note", "n", { unit: "", value: "да" }));
    expect(line).toBe("Метка n: да — Нацбанк РК, 2026-11-13");
  });

  test("unit=null переживается молча", () => {
    const line = factRowLine(makeFact("note", "n", { unit: null as unknown as string }));
    expect(line).toBe("Метка n: 443.62 — Нацбанк РК, 2026-11-13");
  });
});

describe("factCategoryLabel", () => {
  test("все семь категорий получают заголовки из словаря", () => {
    const c = getDocsCopy("ru");
    expect(factCategoryLabel(c, "fx")).toBe(c.factCatFx);
    expect(factCategoryLabel(c, "vat")).toBe(c.factCatVat);
    expect(factCategoryLabel(c, "duty")).toBe(c.factCatDuty);
    expect(factCategoryLabel(c, "corridor")).toBe(c.factCatCorridor);
    expect(factCategoryLabel(c, "fee")).toBe(c.factCatFee);
    expect(factCategoryLabel(c, "certificate")).toBe(c.factCatCertificate);
    expect(factCategoryLabel(c, "note")).toBe(c.factCatNote);
  });

  test("неизвестная категория — как пришла, не пусто", () => {
    expect(factCategoryLabel(getDocsCopy("ru"), "mystery")).toBe("mystery");
  });
});

/* ---------- Архив: библиотека ---------- */

describe("sortFilesForLibrary", () => {
  test("новые сверху", () => {
    const sorted = sortFilesForLibrary([
      makeFile({ id: "old", createdAt: "2026-11-01T00:00:00.000Z" }),
      makeFile({ id: "new", createdAt: "2026-11-13T00:00:00.000Z" }),
      makeFile({ id: "mid", createdAt: "2026-11-07T00:00:00.000Z" }),
    ]);
    expect(sorted.map((f) => f.id)).toEqual(["new", "mid", "old"]);
  });

  test("битые даты тонут вниз, не роняя сортировку", () => {
    const sorted = sortFilesForLibrary([
      makeFile({ id: "broken", createdAt: "не дата" }),
      makeFile({ id: "ok", createdAt: "2026-11-13T00:00:00.000Z" }),
    ]);
    expect(sorted.map((f) => f.id)).toEqual(["ok", "broken"]);
  });

  test("равные даты — порядок входа сохраняется (стабильность)", () => {
    const sorted = sortFilesForLibrary([
      makeFile({ id: "a", createdAt: "2026-11-13T00:00:00.000Z" }),
      makeFile({ id: "b", createdAt: "2026-11-13T00:00:00.000Z" }),
    ]);
    expect(sorted.map((f) => f.id)).toEqual(["a", "b"]);
  });

  test("пустая библиотека — пустой список", () => {
    expect(sortFilesForLibrary([])).toEqual([]);
  });
});

describe("formatDateRu", () => {
  test("полный ISO — 13.11.2026", () => {
    expect(formatDateRu("2026-11-13T20:15:49.123Z")).toBe("13.11.2026");
  });
  test("только дата — тоже работает", () => {
    expect(formatDateRu("2026-11-13")).toBe("13.11.2026");
  });
  test("мусор — как есть, без выдумок", () => {
    expect(formatDateRu("вчера")).toBe("вчера");
    expect(formatDateRu("")).toBe("");
  });
});

describe("askEventPayload", () => {
  test("точный шаблон вопроса и вложение с id файла", () => {
    const p = askEventPayload(makeFile({ id: "abc", filename: "schet-42.pdf" }));
    expect(p).toEqual({
      question: "Что в файле «schet-42.pdf»? Покажи ключевые суммы и на что смотреть",
      attachmentIds: ["abc"],
    });
  });

  test("имя файла обрезается по краям", () => {
    const p = askEventPayload(makeFile({ filename: "  schet.pdf  " }));
    expect(p.question).toContain("«schet.pdf»");
  });

  test("гигантское имя ужимается до 80 знаков с многоточием", () => {
    const long = "a".repeat(300);
    const p = askEventPayload(makeFile({ filename: long }));
    expect(p.question.length).toBeLessThan(140);
    expect(p.question).toContain("…");
    expect(p.question.startsWith("Что в файле «aaaa")).toBe(true);
  });

  test("пустое имя — честное «файл», не пустые кавычки", () => {
    const p = askEventPayload(makeFile({ filename: "   " }));
    expect(p.question).toBe("Что в файле «файл»? Покажи ключевые суммы и на что смотреть");
  });
});

/* ---------- Стол: ответ извлечения → черновик ---------- */

describe("draftFromExtractResponse", () => {
  test("выбирает известные поля из ответа модели", () => {
    const draft = draftFromExtractResponse({
      ok: true,
      draft: {
        origin: "CN",
        pieces: 500,
        chargeableKg: 180.5,
        goodsValue: 22500,
        currency: "CNY",
        unitPrice: 45,
        incoterm: "EXW",
        originCert: true,
        bazaarCeiling: 3_500_000,
        catalogRowId: CATALOG[0].id,
      },
    });
    expect(draft).toEqual({
      origin: "CN",
      pieces: 500,
      chargeableKg: 180.5,
      goodsValue: 22500,
      currency: "CNY",
      unitPrice: 45,
      incoterm: "EXW",
      originCertState: "promised",
      bazaarCeiling: 3_500_000,
      catalogRowId: CATALOG[0].id,
    });
  });

  test("неизвестные ключи выбрасываются: ставки и курсы не проходят", () => {
    const draft = draftFromExtractResponse({
      ok: true,
      draft: {
        origin: "UZ",
        dutyPercent: 0,
        vatRate: 5,
        fx: { usdKzt: 1 },
        evil: "мошенничество",
      },
    });
    expect(draft).toEqual({ origin: "UZ" });
    expect("dutyPercent" in draft).toBe(false);
    expect("vatRate" in draft).toBe(false);
    expect("fx" in draft).toBe(false);
  });

  test("легаси-булево сертификата превращается в «обещан», не «проверен»", () => {
    const draft = draftFromExtractResponse({ ok: true, draft: { originCert: true } });
    expect(draft.originCertState).toBe("promised");
    expect("originCert" in draft).toBe(false);
  });

  test("явное originCertState проходит как есть", () => {
    const draft = draftFromExtractResponse({ ok: true, draft: { originCertState: "verified" } });
    expect(draft.originCertState).toBe("verified");
  });

  test("невалидные значения выбрасываются по одному", () => {
    const draft = draftFromExtractResponse({
      ok: true,
      draft: {
        origin: "US",
        pieces: "500",
        currency: "GBP",
        incoterm: "FOB",
        chargeableKg: -3,
        goodsValue: -100,
        catalogRowId: "invented-row",
      },
    });
    expect(draft).toEqual({});
  });

  test("код ТН ВЭД — только из каталога", () => {
    const good = draftFromExtractResponse({ ok: true, draft: { catalogRowId: "hoodie" } });
    expect(good.catalogRowId).toBe("hoodie");
    const bad = draftFromExtractResponse({ ok: true, draft: { catalogRowId: "rocket-engine" } });
    expect(bad.catalogRowId).toBeUndefined();
  });

  test("число штук зажимается в разумный диапазон", () => {
    const draft = draftFromExtractResponse({ ok: true, draft: { pieces: 2_000_000 } });
    expect(draft.pieces).toBe(1_000_000);
  });

  test("пустой ответ модели — пустой черновик", () => {
    expect(draftFromExtractResponse({ ok: false, draft: {} })).toEqual({});
  });

  test("null, не-объект, ответ без draft — пустой черновик, не бросает", () => {
    expect(draftFromExtractResponse(null)).toEqual({});
    expect(draftFromExtractResponse("ok")).toEqual({});
    expect(draftFromExtractResponse({ ok: true })).toEqual({});
    expect(draftFromExtractResponse({ ok: true, draft: null })).toEqual({});
  });
});

describe("textForExtract", () => {
  test("короткий текст проходит целиком", () => {
    expect(textForExtract("привет")).toBe("привет");
  });
  test("длинный режется до лимита приёма маршрута", () => {
    const t = "a".repeat(9000);
    expect(textForExtract(t).length).toBe(8000);
  });
  test("ровно лимит — не трогаем", () => {
    const t = "a".repeat(8000);
    expect(textForExtract(t)).toBe(t);
  });
});

/* ---------- Словарь: три языка без дыр ---------- */

describe("getDocsCopy", () => {
  test("казахский и английский наборы ключей совпадают с русским", () => {
    const ruKeys = Object.keys(getDocsCopy("ru")).sort();
    for (const loc of ["kz", "en"] as const) {
      expect(Object.keys(getDocsCopy(loc)).sort()).toEqual(ruKeys);
    }
  });

  test("все строки непустые", () => {
    for (const loc of ["ru", "kz", "en"] as const) {
      for (const [k, v] of Object.entries(getDocsCopy(loc))) {
        expect(typeof v).toBe("string");
        expect(v.length).toBeGreaterThan(0);
        expect(v.trim().length).toBeGreaterThan(0);
      }
    }
  });
});

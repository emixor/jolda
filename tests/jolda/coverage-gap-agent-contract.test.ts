/**
 * Контракты чистых модулей, не закрытые существующими сьютами:
 *  - манифест инструментов Жола и его словари (READ/WRITE, подписи, вердикты);
 *  - matchCatalogRows напрямую (в сьютах агента он проверялся только через
 *    search_hs_code и расчёт полки — контракт «описание → строка каталога»
 *    не имел собственных тестов);
 *  - extractJson из @/ai/server — настоящий разбор ответов модели
 *    (в агентных файлах он работает под моком, здесь — как есть);
 *  - мелкие помощники: humanSize, hasText, cn.
 *
 * Без БД: модули, транзитивно импортирующие @/lib/db, не делают запросов —
 * PrismaClient ленивый. DATABASE_URL выставлен на общую тестовую базу
 * на всякий случай (единый паттерн сьюта).
 */
process.env.DATABASE_URL = "file:/home/z/my-project/db/api-tests.db";

import { describe, expect, test } from "bun:test";
import {
  READ_TOOL_NAMES,
  TOOL_LABELS_RU,
  TOOL_MANIFEST,
  VERDICT_RU,
  WRITE_TOOL_NAMES,
  ToolError,
  matchCatalogRows,
} from "@/lib/agent/tools";
import { extractJson } from "@/ai/server";
import { humanSize } from "@/lib/files/types";
import { hasText } from "@/lib/files/extract";
import { cn } from "@/lib/utils";

/* ─────────────────── Манифест инструментов ─────────────────── */

describe("инструменты: манифест и словари", () => {
  test("чтение — ровно восемь известных имён (порядок манифеста)", () => {
    expect(READ_TOOL_NAMES).toEqual([
      "calculate_landed_cost",
      "read_document",
      "list_files",
      "web_search",
      "get_verified_facts",
      "search_hs_code",
      "query_archive",
      "find_pool",
    ]);
  });

  test("запись — ровно три, и все требуют человека", () => {
    expect(WRITE_TOOL_NAMES).toEqual(["update_shipment", "opt_in_pool", "report_queue"]);
    for (const t of TOOL_MANIFEST) {
      if (!t.readOnly) {
        expect(t.descriptionRu).toContain("подтверждения человека");
      }
    }
  });

  test("каждый из 11 инструментов описан и подписан по-русски", () => {
    expect(TOOL_MANIFEST.length).toBe(11);
    expect(new Set(TOOL_MANIFEST.map((t) => t.name)).size).toBe(11);
    for (const t of TOOL_MANIFEST) {
      expect(t.descriptionRu.trim().length).toBeGreaterThan(10);
      expect(t.inputSchema.type).toBe("object");
      expect(TOOL_LABELS_RU[t.name].trim().length).toBeGreaterThan(2);
    }
    // словарь подписей не шире манифеста: мёртвых ключей нет
    expect(Object.keys(TOOL_LABELS_RU).length).toBe(11);
  });

  test("VERDICT_RU — дословная карта вердиктов движка (rename рвёт карточки)", () => {
    expect(VERDICT_RU).toEqual({
      SELLS: "ПРОДАЁТСЯ",
      TIGHT: "ВПРИТЫК",
      NO_SELL: "НЕ ПРОДАЁТСЯ",
      BURN: "СГОРИТ",
    });
  });

  test("ToolError — это Error с честным именем класса", () => {
    const e = new ToolError("не нашёл товар в каталоге");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("ToolError");
    expect(e.message).toBe("не нашёл товар в каталоге");
  });
});

/* ─────────────────── Подбор каталога ─────────────────── */

describe("matchCatalogRows: описание словами → строки каталога", () => {
  test("морфология: «свитер хлопок» и «кроссовки» находят свои позиции", () => {
    expect(matchCatalogRows("свитер хлопок", 1).map((r) => r.id)).toEqual(["hoodie"]);
    expect(matchCatalogRows("кроссовки", 1).map((r) => r.id)).toEqual(["sneakers"]);
    expect(matchCatalogRows("плитка керамическая", 3)[0].id).toBe("tile");
  });

  test("лимит respected: без лимита — до трёх, с лимитом один — один", () => {
    const three = matchCatalogRows("плитка керамическая");
    expect(three.length).toBeLessThanOrEqual(3);
    expect(three.length).toBeGreaterThan(0);
    const one = matchCatalogRows("плитка керамическая", 1);
    expect(one.length).toBe(1);
  });

  test("чужой мир слов — честный пустой список, не «что-то похожее»", () => {
    expect(matchCatalogRows("кварк-глюонная плазма")).toEqual([]);
    expect(matchCatalogRows("")).toEqual([]);
    expect(matchCatalogRows("   ")).toEqual([]);
  });

  test("ранжирование: точное слово тяжелее общего корня", () => {
    // «худи» — ключевое слово каталога: худи обязано быть выше плитки
    const top = matchCatalogRows("худи и плитка", 3);
    expect(top[0].id).toBe("hoodie");
    expect(top.map((r) => r.id)).toContain("tile");
  });
});

/* ─────────────────── extractJson: разбор ответов модели ─────────────────── */

describe("extractJson: модель любит оборачивать в ```json", () => {
  test("забор кода из Markdown-забора", () => {
    expect(extractJson('преамбула\n```json\n{"pieces": 500}\n```\nэпилог')).toEqual({
      pieces: 500,
    });
  });

  test("голый JSON и JSON внутри болтовни", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('Вот ответ: {"origin":"CN","pieces":200} — держи')).toEqual({
      origin: "CN",
      pieces: 200,
    });
  });

  test("первый { и последний }: вложенные объекты не рвутся", () => {
    expect(extractJson('{"outer":{"inner":2}}')).toEqual({ outer: { inner: 2 } });
  });

  test("нет фигурных скобок — null, битый JSON — null, не исключение", () => {
    expect(extractJson("просто текст без объектов")).toBeNull();
    expect(extractJson("{не json")).toBeNull();
    expect(extractJson("{закрыто раньше] }")).toBeNull();
    expect(extractJson("[1,2,3]")).toBeNull(); // массивы — не объект
    expect(extractJson("")).toBeNull();
  });
});

/* ─────────────────── Мелкие помощники ─────────────────── */

describe("мелкие помощники", () => {
  test("hasText: пробелы — это не текст", () => {
    expect(hasText("текст")).toBe(true);
    expect(hasText("  с пробелами  ")).toBe(true);
    expect(hasText("")).toBe(false);
    expect(hasText("   ")).toBe(false);
    expect(hasText("\n\t")).toBe(false);
    expect(hasText(null)).toBe(false);
    expect(hasText(undefined)).toBe(false);
  });

  test("humanSize: человекочитаемые размеры файлов", () => {
    expect(humanSize(0)).toBe("0 Б");
    expect(humanSize(1024)).toBe("1 КБ");
    expect(humanSize(1536)).toBe("2 КБ"); // округление вверх до целого КБ
    expect(humanSize(5 * 1024 * 1024)).toBe("5.0 МБ");
    expect(humanSize(300 * 1024 * 1024)).toBe("300.0 МБ");
  });

  test("cn: склейка классов с выбрасыванием ложных", () => {
    expect(cn("a", "b")).toBe("a b");
    expect(cn("a", false && "b", undefined, "c")).toBe("a c");
    expect(cn("a", { b: true, d: false })).toBe("a b");
  });
});

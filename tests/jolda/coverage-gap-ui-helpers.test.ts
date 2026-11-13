/**
 * Разрывы чистого клиентского слоя:
 *  - @/lib/store: whatIfOverrides / hasManualEdits / initialShipment и ДЕЙСТВИЯ
 *    стора (setUzPost, patchShipment, loadStory, freezePromise с потолком 60,
 *    removePromise, toggleJol и т.д.). Кнопки UI в основном делегируют именно
 *    им — компоненты battle-tested, рефакторить не стали, покрыт слой под ними.
 *    localStorage в bun нет — ставим минимальный полифилл до импорта стора
 *    (persist читает фабрику хранения лениво, в afterAll полифилл снимаем).
 *  - три-локальность копирайта: @/copy/files (не был покрыт вовсе),
 *    @/copy/agent (был только ru/en), @/copy/index (главный копирайт —
 *    ни одного теста). Паритет ключей ru/kz/en + ни одной пустой строки.
 *
 * Без собственных таблиц: стора и копирайт не ходят в БД; импорт
 * @/lib/agent/tools (для сверки имён инструментов) конструирует
 * PrismaClient лениво и запросов не делает.
 */
process.env.DATABASE_URL = "file:/home/z/my-project/db/api-tests.db";

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getStory, storyToShipment, STORIES, type PromiseRecord } from "@/engine";
import { TOOL_MANIFEST } from "@/lib/agent/tools";
import { getAgentCopy, type AgentCopy } from "@/copy/agent";
import { getFilesCopy, type FilesCopy } from "@/copy/files";
import { getCopy, LOCALES, type Copy } from "@/copy";

/* ─────────────────── Полифилл localStorage для persist ─────────────────── */

const backing = new Map<string, string>();
const storageStub: Storage = {
  length: 0,
  clear: () => backing.clear(),
  getItem: (k) => (backing.has(k) ? backing.get(k)! : null),
  key: () => null,
  removeItem: (k) => void backing.delete(k),
  setItem: (k, v) => void backing.set(k, v),
};
(globalThis as Record<string, unknown>).localStorage = storageStub;

type StoreModule = typeof import("@/lib/store");
let S: StoreModule;

beforeAll(async () => {
  S = await import("@/lib/store");
});

afterAll(() => {
  delete (globalThis as Record<string, unknown>).localStorage;
});

/* ─────────────────── Помощники для копирайта ─────────────────── */

/** Рекурсивный сбор пустых строк: путь до каждой. */
function emptyStrings(node: unknown, path: string, out: string[]): void {
  if (typeof node === "string") {
    if (node.trim().length === 0) out.push(path);
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, i) => emptyStrings(item, `${path}[${i}]`, out));
    return;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) emptyStrings(v, `${path}.${k}`, out);
  }
}

function expectNoEmptyStrings(copy: unknown, name: string): void {
  const out: string[] = [];
  emptyStrings(copy, name, out);
  expect(out).toEqual([]);
}

/* ─────────────────── whatIfOverrides ─────────────────── */

describe("whatIfOverrides: что-если → допущения движка", () => {
  test("пустое что-если — пустые допущения", () => {
    expect(
      S.whatIfOverrides({ usdKzt: null, railFreightUsdPerKg: null, brokerFeeKzt: null, queueHoursHigh: null, railTerminalUsd: null }),
    ).toEqual({});
  });

  test("частичное что-если тащит только заполненное", () => {
    expect(S.whatIfOverrides({ usdKzt: 480, railFreightUsdPerKg: null, brokerFeeKzt: null, queueHoursHigh: null, railTerminalUsd: null })).toEqual({ fx: { usdKzt: 480 } });
    expect(S.whatIfOverrides({ usdKzt: null, railFreightUsdPerKg: 2.1, brokerFeeKzt: null, queueHoursHigh: 30, railTerminalUsd: null })).toEqual({ railFreightUsdPerKg: 2.1, queueHoursHighOverride: 30 });
  });

  test("полное что-если — все пять допущений с серверными ключами", () => {
    expect(
      S.whatIfOverrides({ usdKzt: 500, railFreightUsdPerKg: 2.5, brokerFeeKzt: 90_000, queueHoursHigh: 40, railTerminalUsd: 150 }),
    ).toEqual({
      fx: { usdKzt: 500 },
      railFreightUsdPerKg: 2.5,
      brokerFeeKzt: 90_000,
      queueHoursHighOverride: 40,
      railTerminalUsd: 150,
    });
  });
});

/* ─────────────────── hasManualEdits ─────────────────── */

describe("hasManualEdits: «менять историю или вернуть фикстуру?»", () => {
  function pristine() {
    const story = getStory("hoodies")!;
    return {
      storyId: story.id,
      shipment: storyToShipment(story),
      messageText: story.message,
      whatIf: { usdKzt: null, railFreightUsdPerKg: null, brokerFeeKzt: null, queueHoursHigh: null, railTerminalUsd: null },
    };
  }

  test("нетронутое состояние истории — ложь (кнопки «сменить?» не будет)", () => {
    expect(S.hasManualEdits(pristine())).toBe(false);
  });

  test("правка любого поля партии замечается", () => {
    const state = pristine();
    state.shipment = { ...state.shipment, pieces: 250 };
    expect(S.hasManualEdits(state)).toBe(true);
  });

  test("что-если тоже правка: курс 500 в поле — уже не фикстура", () => {
    const state = pristine();
    state.whatIf = { ...state.whatIf, usdKzt: 500 };
    expect(S.hasManualEdits(state)).toBe(true);
  });

  test("другое сообщение поставщику — тоже рука человека", () => {
    const state = pristine();
    state.messageText = "Другой текст";
    expect(S.hasManualEdits(state)).toBe(true);
  });

  test("неизвестная история (storyId null) — честное «да, правлено»", () => {
    const state = pristine();
    state.storyId = null;
    expect(S.hasManualEdits(state)).toBe(true);
  });
});

/* ─────────────────── initialShipment и действия стора ─────────────────── */

describe("store: гидратация и действия (делегация кнопок UI)", () => {
  test("initialShipment: дефолтная история — худи из Иу", () => {
    const init = S.initialShipment();
    expect(init.storyId).toBe("hoodies");
    expect(init.shipment.catalogRowId).toBe("hoodie");
    expect(typeof init.messageText).toBe("string");
    expect(STORIES.find((s) => s.default)?.id).toBe("hoodies");
  });

  test("setLocale / setView / setMessageText / setExpandedRoute", () => {
    const st = S.useJolda.getState();
    st.setLocale("kz");
    expect(S.useJolda.getState().locale).toBe("kz");
    S.useJolda.getState().setLocale("ru");

    S.useJolda.getState().setView("pool");
    expect(S.useJolda.getState().view).toBe("pool");
    S.useJolda.getState().setView("desk");

    S.useJolda.getState().setMessageText("привет");
    expect(S.useJolda.getState().messageText).toBe("привет");

    S.useJolda.getState().setExpandedRoute("cn-rail");
    expect(S.useJolda.getState().expandedRouteId).toBe("cn-rail");
    S.useJolda.getState().setExpandedRoute(null);
  });

  test("loadStory: партия и сообщение переключаются, что-если сбрасывается", () => {
    S.useJolda.getState().setWhatIf({ usdKzt: 500, railFreightUsdPerKg: null, brokerFeeKzt: null, queueHoursHigh: null, railTerminalUsd: null });
    S.useJolda.getState().loadStory("grapes");
    const after = S.useJolda.getState();
    expect(after.storyId).toBe("grapes");
    expect(after.shipment.catalogRowId).toBe("grapes");
    expect(after.messageText).toBe(getStory("grapes")!.message);
    expect(after.whatIf.usdKzt).toBeNull(); // фикстура не наследует чужие что-если
    expect(after.expandedRouteId).toBeNull();

    // несуществующая история — молча ничего не меняет
    S.useJolda.getState().loadStory("no-such-story");
    expect(S.useJolda.getState().storyId).toBe("grapes");
    S.useJolda.getState().loadStory("hoodies");
  });

  test("patchShipment и setUzPost (кнопки роут-карточек и чекбоксов)", () => {
    S.useJolda.getState().patchShipment({ pieces: 250, targetMarginPct: 35 });
    let s = S.useJolda.getState().shipment;
    expect(s.pieces).toBe(250);
    expect(s.targetMarginPct).toBe(35);
    expect(s.catalogRowId).toBe("hoodie"); // остальные поля не тронуты

    S.useJolda.getState().setUzPost("kaplanbek");
    expect(S.useJolda.getState().shipment.uzPostId).toBe("kaplanbek");
    S.useJolda.getState().loadStory("hoodies");
  });

  test("setWhatIf + resetWhatIf (кнопка «Сбросить что-если»)", () => {
    S.useJolda.getState().setWhatIf({ usdKzt: 470, railFreightUsdPerKg: 2.2, brokerFeeKzt: 80_000, queueHoursHigh: 24, railTerminalUsd: 120 });
    expect(S.useJolda.getState().whatIf.railTerminalUsd).toBe(120);
    S.useJolda.getState().resetWhatIf();
    const w = S.useJolda.getState().whatIf;
    expect(w.usdKzt).toBeNull();
    expect(w.railTerminalUsd).toBeNull();
  });

  test("setPreflightCheck (чекбоксы префлайта)", () => {
    S.useJolda.getState().setPreflightCheck("st-1", "have");
    S.useJolda.getState().setPreflightCheck("cert", "none");
    expect(S.useJolda.getState().preflightChecks).toEqual({ "st-1": "have", cert: "none" });
    S.useJolda.getState().setPreflightCheck("st-1", "unknown");
    expect(S.useJolda.getState().preflightChecks["st-1"]).toBe("unknown");
  });

  test("freezePromise: новые сверху, потолок 60 — архив не растёт вечно", () => {
    const base = getStory("hoodies")!;
    for (let i = 1; i <= 62; i++) {
      S.useJolda.getState().freezePromise({
        publicId: `J-STORE${String(i).padStart(2, "0")}`,
        version: 1,
        createdAtIso: new Date().toISOString(),
        validUntilIso: new Date().toISOString(),
        fingerprint: "aaaaaaaa",
        routeId: "cn-truck",
        postId: null,
        shelfCostPerUnit: 5866,
        suggestedPrice: 7333,
        clientPrice: 7100,
        totalKzt: 1_173_127,
        arrivalLowDays: 8.3,
        arrivalHighDays: 10.6,
        includedRu: [],
        excludedRu: [],
        unitLabelRu: "шт",
        catalogRow: { id: "hoodie", nameRu: base.title, tnved: "6110 20 100 0", unitKind: "piece" },
        shipment: storyToShipment(base),
      } as unknown as PromiseRecord);
    }
    const st = S.useJolda.getState();
    expect(st.promises.length).toBe(60);
    expect(st.promises[0].publicId).toBe("J-STORE62"); // новые сверху
    expect(st.lastPromisePublicId).toBe("J-STORE62");
    // дубликат по publicId не размножает архив
    S.useJolda.getState().freezePromise(st.promises[0]);
    expect(S.useJolda.getState().promises.length).toBe(60);
  });

  test("removePromise: уходит и запись, и указатель «последнего» (кнопка архива)", () => {
    const st = S.useJolda.getState();
    const target = st.promises[0].publicId;
    S.useJolda.getState().removePromise(target);
    const after = S.useJolda.getState();
    expect(after.promises.some((p) => p.publicId === target)).toBe(false);
    expect(after.lastPromisePublicId).toBeNull();

    // удаление чужого не трогает указатель
    const keep = after.promises[0].publicId;
    S.useJolda.getState().setLastPromise(keep);
    S.useJolda.getState().removePromise(after.promises[1].publicId);
    expect(S.useJolda.getState().lastPromisePublicId).toBe(keep);
  });

  test("toggleJol: без аргумента — инверсия, с аргументом — явно (FAB и шапка)", () => {
    S.useJolda.getState().toggleJol();
    expect(S.useJolda.getState().jolOpen).toBe(true);
    S.useJolda.getState().toggleJol();
    expect(S.useJolda.getState().jolOpen).toBe(false);
    S.useJolda.getState().toggleJol(true);
    expect(S.useJolda.getState().jolOpen).toBe(true);
    S.useJolda.getState().toggleJol(false);
    expect(S.useJolda.getState().jolOpen).toBe(false);
  });
});

/* ─────────────────── Копирайт: три локали ─────────────────── */

describe("copy: главный копирайт — паритет ru/kz/en", () => {
  test("LOCALES: три записи с человекочитаемыми ярлыками", () => {
    expect(LOCALES).toEqual([
      { id: "ru", label: "RU" },
      { id: "kz", label: "KZ" },
      { id: "en", label: "EN" },
    ]);
  });

  test("ключи верхнего уровня совпадают во всех трёх локалях", () => {
    const ruKeys = Object.keys(getCopy("ru")).sort();
    expect(Object.keys(getCopy("kz")).sort()).toEqual(ruKeys);
    expect(Object.keys(getCopy("en")).sort()).toEqual(ruKeys);
  });

  test("ни одной пустой строки ни в одной локали (глубокий обход)", () => {
    expectNoEmptyStrings(getCopy("ru"), "copy.ru");
    expectNoEmptyStrings(getCopy("kz"), "copy.kz");
    expectNoEmptyStrings(getCopy("en"), "copy.en");
  });

  test("выбор неизвестной локали не падает — отдаёт русскую", () => {
    expect(getCopy("kz")).toBeDefined();
    const byString = getCopy as unknown as (l: string) => Copy;
    expect(byString("xx")).toBe(getCopy("ru"));
  });
});

describe("copy: файловый копирайт — три локали (не был покрыт вовсе)", () => {
  test("ключи ru/kz/en совпадают", () => {
    const ruKeys = Object.keys(getFilesCopy("ru")).sort();
    expect(Object.keys(getFilesCopy("kz")).sort()).toEqual(ruKeys);
    expect(Object.keys(getFilesCopy("en")).sort()).toEqual(ruKeys);
  });

  test("все значения непустые (глубокий обход)", () => {
    expectNoEmptyStrings(getFilesCopy("ru"), "files.ru");
    expectNoEmptyStrings(getFilesCopy("kz"), "files.kz");
    expectNoEmptyStrings(getFilesCopy("en"), "files.en");
  });

  test("ключевые строки различаются содержательно, а не только ключами", () => {
    expect(getFilesCopy("ru").upload).not.toBe(getFilesCopy("en").upload);
    expect(getFilesCopy("ru").statusReady).toMatch(/\S/);
  });
});

describe("copy: агентский копирайт — kz добавлен к ru/en", () => {
  const locales = ["ru", "kz", "en"] as const;

  test("ключи всех трёх локалей совпадают", () => {
    const ruKeys = Object.keys(getAgentCopy("ru")).sort();
    for (const loc of locales) {
      expect(Object.keys(getAgentCopy(loc)).sort()).toEqual(ruKeys);
    }
  });

  test("подписи инструментов покрывают манифест во всех локалях", () => {
    const manifestNames = TOOL_MANIFEST.map((t) => t.name).sort();
    for (const loc of locales) {
      expect(Object.keys(getAgentCopy(loc).toolLabels).sort()).toEqual(manifestNames);
    }
  });

  test("ни одной пустой строки (глубокий обход, включая toolLabels)", () => {
    for (const loc of locales) {
      expectNoEmptyStrings(getAgentCopy(loc), `agent.${loc}`);
    }
  });

  test("риски во всех локалях: подпись есть для каждого уровня", () => {
    for (const loc of locales) {
      const c: AgentCopy = getAgentCopy(loc);
      expect(c.riskLow).toBeTruthy();
      expect(c.riskMedium).toBeTruthy();
      expect(c.riskHigh).toBeTruthy();
    }
  });
});

/* ─────────────────── Файловый копирайт: тип ─────────────────── */

describe("copy: FilesCopy тип — форма фиксирована (rename рвёт UI)", () => {
  test("ключевой набор строк на месте", () => {
    const c: FilesCopy = getFilesCopy("ru");
    for (const key of [
      "upload",
      "dropHint",
      "remove",
      "delete",
      "preview",
      "statusReady",
      "statusFailed",
      "categoryPdf",
      "errTooLarge",
    ] as const) {
      expect(typeof c[key]).toBe("string");
    }
  });
});

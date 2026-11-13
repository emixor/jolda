/**
 * Чистые помощники агентской консоли: группировка хода, санитайз патча,
 * голос, вложения, ключи localStorage. Логика без React — поэтому здесь.
 */
import { describe, expect, test } from "bun:test";
import {
  AGENT_ASK_EVENT,
  AGENT_MODE_STORAGE_KEY,
  AGENT_SESSION_STORAGE_KEY,
  MAX_ATTACHMENTS,
  MIN_VOICE_MS,
  RECORDER_MIME_CANDIDATES,
  canAddAttachment,
  fileIdsFromChips,
  formatEventLabel,
  groupTurns,
  historyToMessages,
  newSessionId,
  pickRecorderMime,
  resultSnippet,
  riskChip,
  sanitizePatchForClient,
  voiceFilename,
} from "@/lib/agent-client";
import { getAgentCopy } from "@/copy/agent";
import type { AgentEvent } from "@/lib/agent/types";

const ru = getAgentCopy("ru");

function ev(partial: Partial<AgentEvent> & { type: AgentEvent["type"] }): AgentEvent {
  return { at: "2026-11-13T12:00:00.000Z", ...partial };
}

/* ────────────────── Ключи и константы ────────────────── */

describe("agent-client: константы", () => {
  test("ключи localStorage и события — дословно (rename рвёт сохранённое)", () => {
    expect(AGENT_MODE_STORAGE_KEY).toBe("jolda-agent-mode");
    expect(AGENT_SESSION_STORAGE_KEY).toBe("jolda-agent-session");
    expect(AGENT_ASK_EVENT).toBe("jolda:ask");
  });

  test("лимиты: 5 вложений, минимум записи 800 мс", () => {
    expect(MAX_ATTACHMENTS).toBe(5);
    expect(MIN_VOICE_MS).toBe(800);
  });

  test("newSessionId: jolda-ui- + uuid v4, все уникальны", () => {
    const re = /^jolda-ui-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const id = newSessionId();
      expect(id).toMatch(re);
      seen.add(id);
    }
    expect(seen.size).toBe(50);
  });
});

/* ────────────────── Санитайз патча ────────────────── */

describe("sanitizePatchForClient", () => {
  test("пропускает все 11 полей белого списка с честными значениями", () => {
    const full = {
      targetMarginPct: 35,
      bazaarCeiling: 7100,
      pieces: 200,
      chargeableKg: 180.5,
      goodsValue: 9000,
      unitPrice: 45,
      volumeM3: 0.9,
      incoterm: "DAP",
      originCertState: "verified",
      insuranceOn: true,
      uzPostId: "konysbayeva",
    };
    expect(sanitizePatchForClient(full)).toEqual(full);
  });

  test("null сохраняется только в обнуляемых полях (потолок, объём, пост)", () => {
    expect(sanitizePatchForClient({ bazaarCeiling: null, volumeM3: null, uzPostId: null })).toEqual(
      {
        bazaarCeiling: null,
        volumeM3: null,
        uzPostId: null,
      },
    );
  });

  test("выбрасывает чужие и хакерские поля, прототип не заражается", () => {
    const hacked = JSON.parse(
      '{"targetMarginPct":35,"storyId":"evil","catalogRowId":"evil","description":"evil","__proto__":{"polluted":true}}',
    );
    expect(sanitizePatchForClient(hacked)).toEqual({ targetMarginPct: 35 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("выбрасывает значения не того типа (строка в числовом поле и т.п.)", () => {
    expect(sanitizePatchForClient({ targetMarginPct: "35" })).toEqual({});
    expect(sanitizePatchForClient({ bazaarCeiling: "7100" })).toEqual({});
    expect(sanitizePatchForClient({ volumeM3: NaN })).toEqual({});
    expect(sanitizePatchForClient({ goodsValue: Infinity })).toEqual({});
    expect(sanitizePatchForClient({ pieces: 200.5 })).toEqual({});
    expect(sanitizePatchForClient({ insuranceOn: "yes" })).toEqual({});
    expect(sanitizePatchForClient({ incoterm: "FOB" })).toEqual({});
    expect(sanitizePatchForClient({ originCertState: "maybe" })).toEqual({});
    expect(sanitizePatchForClient({ unitPrice: null })).toEqual({});
  });

  test("пост — зеркало сервера: только конысбаева/капланбек/null", () => {
    expect(sanitizePatchForClient({ uzPostId: "kaplanbek" })).toEqual({ uzPostId: "kaplanbek" });
    expect(sanitizePatchForClient({ uzPostId: "dostyk" })).toEqual({});
    expect(sanitizePatchForClient({ uzPostId: 42 })).toEqual({});
  });

  test("диапазоны зеркалят серверные (маржа ≤90, партия ≥1, потолок ≥0)", () => {
    expect(sanitizePatchForClient({ targetMarginPct: 90 })).toEqual({ targetMarginPct: 90 });
    expect(sanitizePatchForClient({ targetMarginPct: 91 })).toEqual({});
    expect(sanitizePatchForClient({ pieces: 0 })).toEqual({});
    expect(sanitizePatchForClient({ chargeableKg: 0.5 })).toEqual({});
    expect(sanitizePatchForClient({ bazaarCeiling: -1 })).toEqual({});
    expect(sanitizePatchForClient({ volumeM3: 0 })).toEqual({});
  });

  test("не-объекты дают пустой патч", () => {
    expect(sanitizePatchForClient(null)).toEqual({});
    expect(sanitizePatchForClient(undefined)).toEqual({});
    expect(sanitizePatchForClient("targetMarginPct=35")).toEqual({});
    expect(sanitizePatchForClient(42)).toEqual({});
    expect(sanitizePatchForClient([1, 2])).toEqual({});
  });
});

/* ────────────────── Группировка хода ────────────────── */

describe("groupTurns", () => {
  test("пустой список событий — пустой список ходов", () => {
    expect(groupTurns([])).toEqual([]);
  });

  test("ход с парой инструмент+результат и ответом сворачивается в одну модель", () => {
    const turns = groupTurns([
      ev({ type: "turn_start", label: "Жол думает" }),
      ev({
        type: "tool_start",
        toolName: "calculate_landed_cost",
        label: "Считаю полку",
      }),
      ev({
        type: "tool_result",
        toolName: "calculate_landed_cost",
        label: "Считаю полку",
        data: { shelfCostPerUnit: 6820, verdictRu: "НЕ ПРОДАЁТСЯ" },
      }),
      ev({ type: "reply", label: "Ответ", data: { text: "Полка 6820 ₸." } }),
    ]);
    expect(turns.length).toBe(1);
    expect(turns[0].reply).toBe("Полка 6820 ₸.");
    expect(turns[0].permission).toBe(false);
    expect(turns[0].steps.length).toBe(2);
    expect(turns[0].steps[0].kind).toBe("tool");
    expect(turns[0].steps[0].toolName).toBe("calculate_landed_cost");
    expect(turns[0].steps[1].kind).toBe("result");
    expect(turns[0].steps[1].snippet).toBe("полка 6820 ₸ · НЕ ПРОДАЁТСЯ");
  });

  test("permission_request помечает ход ожидающим подтверждения", () => {
    const turns = groupTurns([
      ev({ type: "turn_start" }),
      ev({ type: "tool_start", toolName: "update_shipment", label: "Готовлю правку партии" }),
      ev({ type: "permission_request", toolName: "update_shipment", label: "Готовлю правку партии" }),
    ]);
    expect(turns.length).toBe(1);
    expect(turns[0].permission).toBe(true);
    expect(turns[0].reply).toBe(null);
    expect(turns[0].steps.map((s) => s.kind)).toEqual(["tool", "permission"]);
  });

  test("второй turn_start начинает новый ход", () => {
    const turns = groupTurns([
      ev({ type: "turn_start" }),
      ev({ type: "reply", data: { text: "Первый ответ." } }),
      ev({ type: "turn_start" }),
      ev({ type: "reply", data: { text: "Второй ответ." } }),
    ]);
    expect(turns.length).toBe(2);
    expect(turns[0].reply).toBe("Первый ответ.");
    expect(turns[1].reply).toBe("Второй ответ.");
  });

  test("события до turn_start (продолжение после решения) — ведущий ход", () => {
    const turns = groupTurns([
      ev({ type: "permission_granted", toolName: "update_shipment" }),
      ev({ type: "write_executed", toolName: "update_shipment" }),
    ]);
    expect(turns.length).toBe(1);
    expect(turns[0].steps.map((s) => s.kind)).toEqual(["granted", "executed"]);
    expect(turns[0].reply).toBe(null);
  });

  test("reply без data.text — реплики нет, ход честно без текста", () => {
    const turns = groupTurns([ev({ type: "turn_start" }), ev({ type: "reply", data: undefined })]);
    expect(turns[0].reply).toBe(null);
  });
});

/* ────────────────── Снимки и подписи ────────────────── */

describe("resultSnippet", () => {
  test("полка + вердикт важнее всего", () => {
    expect(
      resultSnippet({ shelfCostPerUnit: 6820, verdictRu: "НЕ ПРОДАЁТСЯ", noteRu: "прочее" }),
    ).toBe("полка 6820 ₸ · НЕ ПРОДАЁТСЯ");
  });

  test("ответ инструмента и заметки читаются первыми строками", () => {
    expect(resultSnippet({ answer: "Счёт на 42 000 ₸." })).toBe("Счёт на 42 000 ₸.");
    expect(resultSnippet({ noteRu: "по этой категории фактов пока нет" })).toBe(
      "по этой категории фактов пока нет",
    );
  });

  test("длинная строка обрезается до 120 со многоточием", () => {
    const long = "а".repeat(300);
    const out = resultSnippet({ text: long });
    expect(out.length).toBe(120);
    expect(out.endsWith("…")).toBe(true);
  });

  test("null и пустота дают пустую строку", () => {
    expect(resultSnippet(null)).toBe("");
    expect(resultSnippet(undefined)).toBe("");
  });
});

describe("formatEventLabel", () => {
  test("каждый тип события получает подпись из копи", () => {
    expect(formatEventLabel(ev({ type: "turn_start" }), ru)).toBe("Жол думает");
    expect(formatEventLabel(ev({ type: "reply" }), ru)).toBe("Ответ");
    expect(
      formatEventLabel(ev({ type: "tool_start", toolName: "calculate_landed_cost" }), ru),
    ).toBe("Считаю полку");
    // Неизвестная форма результата — НЕ сырой JSON, а подпись инструмента:
    // жюри видит интерфейс, логи сервера остаются в БД.
    expect(
      formatEventLabel(
        ev({ type: "tool_result", toolName: "calculate_landed_cost", data: { count: 3 } }),
        ru,
      ),
    ).toBe("Считаю полку");
    expect(formatEventLabel(ev({ type: "permission_request" }), ru)).toBe(
      "Жду вашего подтверждения",
    );
    expect(formatEventLabel(ev({ type: "permission_granted" }), ru)).toBe("Правка подтверждена");
    expect(formatEventLabel(ev({ type: "permission_denied" }), ru)).toBe("Правка отклонена");
    expect(formatEventLabel(ev({ type: "write_executed" }), ru)).toBe("Правка применена");
    expect(formatEventLabel(ev({ type: "error", label: "Запись отключена" }), ru)).toBe(
      "Запись отключена",
    );
    expect(formatEventLabel(ev({ type: "error" }), ru)).toBe("Ошибка");
  });

  test("сырой JSON не попадает в таймлайн: знакомые формы и обрезанные снимки", () => {
    // Веб-поиск: «запрос»: первый источник с датой
    const ws = resultSnippet({
      query: "НДС Казахстан 2026",
      results: [{ name: "Новые ставки НДС", host_name: "alataucitybank.kz", date: "Oct 23, 2025" }],
      text: "длинный текст…",
    });
    expect(ws).toContain("НДС Казахстан 2026");
    expect(ws).toContain("Новые ставки НДС");
    // Строка-JSON парсится и форматируется как объект
    expect(resultSnippet('{"answer":"фрахт 450 000 ₸"}')).toBe("фрахт 450 000 ₸");
    // Обрезанный JSON (compactJson с «…») — спасаем первое имя/текст
    const truncated =
      '{"query":"ставка НДС","results":[{"url":"https://x","name":"Ставка НДС 16%","snippet":"…';
    expect(resultSnippet(truncated)).toContain("Ставка НДС 16%");
    // Нераспознаваемый объект — пусто (UI покажет подпись инструмента), не JSON
    expect(resultSnippet({ weird: true })).toBe("");
    // Не-JSON строка остаётся собой
    expect(resultSnippet("фрахт 450 000 ₸")).toBe("фрахт 450 000 ₸");
    // Список файлов: имя первого + счётчик
    expect(resultSnippet({ files: [{ filename: "schet.pdf" }, { filename: "b.pdf" }] })).toContain(
      "schet.pdf",
    );
  });

  test("подпись инструмента локализуется (en), снимок результата — поверх подписи", () => {
    const en = getAgentCopy("en");
    expect(formatEventLabel(ev({ type: "tool_start", toolName: "web_search" }), en)).toBe(
      "Searching the web",
    );
    expect(
      formatEventLabel(
        ev({
          type: "tool_result",
          toolName: "web_search",
          data: { text: "Курс НБК: 512 ₸/USD." },
        }),
        en,
      ),
    ).toBe("Курс НБК: 512 ₸/USD.");
  });

  test("чип риска: подпись и тон", () => {
    expect(riskChip("low", ru)).toEqual({ label: "низкий риск", tone: "good" });
    expect(riskChip("medium", ru)).toEqual({ label: "средний риск", tone: "saffron" });
    expect(riskChip(undefined, ru)).toEqual({ label: "средний риск", tone: "saffron" });
    expect(riskChip("high", ru)).toEqual({ label: "высокий риск", tone: "risk" });
  });
});

/* ────────────────── Запись голоса ────────────────── */

describe("pickRecorderMime", () => {
  test("все кодеки поддерживаются — первый кандидат (webm/opus)", () => {
    expect(pickRecorderMime(() => true)).toEqual({
      mimeType: "audio/webm;codecs=opus",
      ext: "webm", // контейнер webm: живой ASR читает только WAV и WebM
    });
  });

  test("только webm — базовый webm без кодека", () => {
    const onlyWebm = (m: string) => m === "audio/webm";
    expect(pickRecorderMime(onlyWebm)).toEqual({ mimeType: "audio/webm", ext: "webm" });
  });

  test("только mp4 — сафарийный путь с расширением m4a", () => {
    const onlyMp4 = (m: string) => m === "audio/mp4";
    expect(pickRecorderMime(onlyMp4)).toEqual({ mimeType: "audio/mp4", ext: "m4a" });
  });

  test("ничего не поддерживается — null (UI прячет микрофон)", () => {
    expect(pickRecorderMime(() => false)).toBe(null);
  });

  test("кандидаты ведут в аудио-категорию сервера (webm-голос — аудио, не видео)", () => {
    for (const c of RECORDER_MIME_CANDIDATES) {
      // webm-голос идёт в аудио: categoryFor различает по MIME audio/webm
      expect(c.ext === "webm" || c.ext === "m4a").toBe(true);
    }
  });
});

describe("voiceFilename", () => {
  test("voice-<ts>.<ext> с чисткой расширения", () => {
    expect(voiceFilename("webm", 1731500000000)).toBe("voice-1731500000000.webm");
    expect(voiceFilename("m4a", 42)).toBe("voice-42.m4a");
    expect(voiceFilename(".WEBM", 7)).toBe("voice-7.webm");
  });

  test("пустое расширение падает в webm — конайнер, который ASR читает", () => {
    expect(voiceFilename("", 9)).toBe("voice-9.webm");
    expect(voiceFilename("!!!", 9)).toBe("voice-9.webm");
  });
});

/* ────────────────── Вложения ────────────────── */

describe("вложения: чипы и лимит", () => {
  test("fileIdsFromChips: порядок, дедупликация, срез по 5", () => {
    const chip = (id: string) => ({ id });
    expect(fileIdsFromChips([chip("a"), chip("b"), chip("c")])).toEqual(["a", "b", "c"]);
    expect(fileIdsFromChips([chip("a"), chip("a"), chip("b")])).toEqual(["a", "b"]);
    expect(fileIdsFromChips(["a", "b", "c", "d", "e", "f", "g"].map(chip))).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
  });

  test("мусорные id пропускаются, пустой список — пустой ответ", () => {
    expect(fileIdsFromChips([{ id: 1 }, { id: "ok" }, {}, null] as never)).toEqual(["ok"]);
    expect(fileIdsFromChips([])).toEqual([]);
  });

  test("canAddAttachment: лимит 5", () => {
    expect(canAddAttachment(0)).toBe(true);
    expect(canAddAttachment(4)).toBe(true);
    expect(canAddAttachment(5)).toBe(false);
    expect(canAddAttachment(9)).toBe(false);
  });
});

/* ────────────────── Восстановление истории ────────────────── */

describe("historyToMessages", () => {
  test("реплики пользователя и ассистента становятся ходами", () => {
    const turns = historyToMessages([
      { id: "1", role: "user", content: "Поставь маржу 35%", createdAt: "t1" },
      { id: "2", role: "assistant", content: "Жду подтверждения: Правка партии", createdAt: "t2" },
    ]);
    expect(turns).toEqual([
      { role: "user", text: "Поставь маржу 35%", events: [] },
      { role: "assistant", text: "Жду подтверждения: Правка партии", events: [] },
    ]);
  });

  test("строки-инструменты цепляются таймлайном к следующей реплике", () => {
    const turns = historyToMessages([
      { id: "1", role: "user", content: "Посчитай полку", createdAt: "t1" },
      {
        id: "2",
        role: "tool",
        toolName: "calculate_landed_cost",
        content: '{"shelfCostPerUnit":6820}',
        createdAt: "t2",
      },
      { id: "3", role: "assistant", content: "Полка 6820 ₸.", createdAt: "t3" },
    ]);
    expect(turns.length).toBe(2);
    expect(turns[0]).toEqual({ role: "user", text: "Посчитай полку", events: [] });
    expect(turns[1].role).toBe("assistant");
    expect(turns[1].text).toBe("Полка 6820 ₸.");
    expect(turns[1].events.length).toBe(1);
    expect(turns[1].events[0].type).toBe("tool_result");
    expect(turns[1].events[0].toolName).toBe("calculate_landed_cost");
  });

  test("хвостовые строки-инструменты без реплики — ход из одних шагов", () => {
    const turns = historyToMessages([
      { id: "1", role: "tool", toolName: "update_shipment", content: "{}", createdAt: "t1" },
    ]);
    expect(turns).toEqual([
      {
        role: "assistant",
        text: null,
        events: [
          ev({
            type: "tool_result",
            toolName: "update_shipment",
            label: "update_shipment",
            data: {},
            at: "t1",
          }),
        ],
      },
    ]);
  });

  test("пустая история — пустой список", () => {
    expect(historyToMessages([])).toEqual([]);
  });
});

/**
 * Счастливые пути /api/ai/*: api-routes закрывает только валидацию (400),
 * реальные обмены с моделью не проверялись вовсе. Здесь модель подменена
 * скриптами (helpers/agent-mocks) — проверяем контракты маршрутов:
 *  - extract: черновик полей от модели проходит санитайзер движка;
 *  - draft: числовая верность для писем (спор и опоздание);
 *  - jol: черновик — истина в последней инстанции, выдумки отбрасываются;
 *  - explain: развилка кодов в двух предложениях без новых цифр.
 *
 * Без БД: маршруты ai/* не ходят в базу. Мок @/ai/server ставится
 * импортом helpers/agent-mocks ДО динамического импорта маршрутов.
 */
import "./helpers/agent-mocks";

import { beforeAll, describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { chatMock, resetMocks } from "./helpers/agent-mocks";
import { getStory, storyToShipment } from "@/engine";

const R = {
  extract: {} as typeof import("@/app/api/ai/extract/route"),
  draft: {} as typeof import("@/app/api/ai/draft/route"),
  jol: {} as typeof import("@/app/api/ai/jol/route"),
  explain: {} as typeof import("@/app/api/ai/explain/route"),
};

beforeAll(async () => {
  resetMocks();
  R.extract = await import("@/app/api/ai/extract/route");
  R.draft = await import("@/app/api/ai/draft/route");
  R.jol = await import("@/app/api/ai/jol/route");
  R.explain = await import("@/app/api/ai/explain/route");
});

let ipSeq = 1;
function postReq(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": `198.51.100.${(ipSeq++ % 250) + 1}`,
    },
  });
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

/** Очередь ответов модели на следующий ход. */
function model(...answers: (string | null)[]): void {
  chatMock.script.length = 0;
  for (const a of answers) chatMock.script.push(a);
}

/* ─────────────────── /api/ai/extract ─────────────────── */

describe("ai/extract: черновик полей от модели", () => {
  test("валидный ответ модели доезжает до клиента после санитайзера", async () => {
    model(
      '```json\n{"origin":"CN","pieces":500,"chargeableKg":900,"goodsValue":20000,"currency":"CNY","catalogRowId":"hoodie","bazaarCeiling":7100,"incoterm":"EXW"}\n```',
    );
    const res = await R.extract.POST(
      postReq("http://localhost/api/ai/extract", {
        text: "500 свитеров по 40 юаней, 900 кг, Иу — Шымкент",
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.draft).toEqual({
      origin: "CN",
      pieces: 500,
      chargeableKg: 900,
      goodsValue: 20000,
      currency: "CNY",
      catalogRowId: "hoodie",
      bazaarCeiling: 7100,
      incoterm: "EXW",
    });
    // промпт модели содержит список каталога: код — только из списка
    const lastCall = chatMock.calls[chatMock.calls.length - 1];
    expect(lastCall.some((m) => m.content.includes("hoodie:"))).toBe(true);
  });

  test("модель выдумала код и ставки — санитайзер выкидывает, поля не пропускает", async () => {
    model(
      '{"origin":"CN","pieces":500,"chargeableKg":900,"goodsValue":20000,"currency":"CNY","catalogRowId":"nike-air","dutyPct":15,"targetMarginPct":99,"storyId":"evil"}',
    );
    const res = await R.extract.POST(
      postReq("http://localhost/api/ai/extract", { text: "счёт от поставщика на 500 шт" }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.draft).toEqual({
      origin: "CN",
      pieces: 500,
      chargeableKg: 900,
      goodsValue: 20000,
      currency: "CNY",
    });
    expect(data.draft as Record<string, unknown>).not.toHaveProperty("catalogRowId");
    expect(data.draft as Record<string, unknown>).not.toHaveProperty("dutyPct");
    expect(data.draft as Record<string, unknown>).not.toHaveProperty("storyId");
  });

  test("модель молчит — честный пустой ответ, клиент падает на локальный парсер", async () => {
    model(null);
    const res = await R.extract.POST(
      postReq("http://localhost/api/ai/extract", { text: "Сообщение поставщика" }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(false);
    expect(data.draft).toEqual({});
  });
});

/* ─────────────────── /api/ai/draft ─────────────────── */

describe("ai/draft: письмо экспедитору (спор)", () => {
  function disputeBody() {
    return {
      kind: "dispute",
      paragraph: "Шаблон: сверим строки по счёту, разница 85 752 ₸.",
      flags: [
        { textRu: "Фантомные строки на 85 752 ₸", amountKzt: 85752 },
        { textRu: "Вес +6,1% против обещания", amountKzt: 12251 },
      ],
      netShiftedKzt: 98003,
      promise: { publicId: "J-GOLD01", fingerprint: "abcd1234" },
    };
  }

  test("верная цифрами реплика доезжает как есть", async () => {
    model("Сверим строки: фантомы 85 752 ₸, вес 12 251 ₸, итог 98 003 ₸.");
    const res = await R.draft.POST(postReq("http://localhost/api/ai/draft", disputeBody()));
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.text).toBe("Сверим строки: фантомы 85 752 ₸, вес 12 251 ₸, итог 98 003 ₸.");
  });

  test("модель добавила свою цифру — текст выброшен", async () => {
    model("Экономия составит 55 000 ₸, всё в порядке.");
    const res = await R.draft.POST(postReq("http://localhost/api/ai/draft", disputeBody()));
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(false);
    expect(data.text).toBeNull();
  });

  test("модель молчит — честный отказ, не выдумка", async () => {
    model(null);
    const res = await R.draft.POST(postReq("http://localhost/api/ai/draft", disputeBody()));
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(false);
    expect(data.text).toBeNull();
  });
});

describe("ai/draft: записка клиенту об опоздании", () => {
  function delayBody() {
    return { kind: "delay", goodsName: "виноград", newDate: "17 ноября", reason: "очередь на границе" };
  }

  test("дата 17 ноября — единственная разрешённая цифра", async () => {
    model(
      "Здравствуйте! По винограду сдвиг: машина стоит в очереди на границе. Ставлю новую дату — 17 ноября. Если не успеем — скажу честно, деньги верну.",
    );
    const res = await R.draft.POST(postReq("http://localhost/api/ai/draft", delayBody()));
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.text).toContain("17 ноября");
  });

  test("модель втянула трёхзначное число (300 дней) — отказ", async () => {
    // ≤99 без % и валюты — «счёт дней» — разрешены правилом честности;
    // трёхзначные числа обязаны существовать в известных.
    model("Приедет через 300 дней к 17 ноября, извинения.");
    const res = await R.draft.POST(postReq("http://localhost/api/ai/draft", delayBody()));
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(false);
    expect(data.text).toBeNull();
  });
});

/* ─────────────────── /api/ai/jol ─────────────────── */

describe("ai/jol: черновик — истина в последней инстанции", () => {
  const context = "Маршрут cn-truck: полка 5 866 ₸ за штуку, Итого 1 173 127 ₸.";
  const template = "Полка 5 866 ₸ за худи, итого по обещанию 1 173 127 ₸.";

  test("верный парафраз доезжает", async () => {
    model("Полка — 5 866 ₸ за штуку, итог 1 173 127 ₸.");
    const res = await R.jol.POST(
      postReq("http://localhost/api/ai/jol", { question: "Почём полка?", context, template }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.text).toBe("Полка — 5 866 ₸ за штуку, итог 1 173 127 ₸.");
  });

  test("модель добавила цифру — в ответ уходит черновик", async () => {
    model("Полка 5 866 ₸, а экономия 99 999 ₸.");
    const res = await R.jol.POST(
      postReq("http://localhost/api/ai/jol", { question: "Почём полка?", context, template }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.text).toBe(template);
  });

  test("модель назвала коридор, которого нет в контексте, — черновик честнее", async () => {
    // в контексте только cn-truck; «ж/д» в ответе — выдумка
    model("По ж/д дешевле: полка 5 866 ₸.");
    const res = await R.jol.POST(
      postReq("http://localhost/api/ai/jol", { question: "Как дешевле?", context, template }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.text).toBe(template);
  });

  test("модель молчит — черновик и есть ответ", async () => {
    model(null);
    const res = await R.jol.POST(
      postReq("http://localhost/api/ai/jol", { question: "Почём полка?", context, template }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.text).toBe(template);
  });

  test("без черновика: честный ответ по контексту проходит", async () => {
    model("Полка 5 866 ₸ за худи, итого 1 173 127 ₸.");
    const res = await R.jol.POST(
      postReq("http://localhost/api/ai/jol", { question: "Сколько итог?", context, template: "" }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.text).toBe("Полка 5 866 ₸ за худи, итого 1 173 127 ₸.");
  });

  test("без черновика: выдуманный коридор — честный отказ", async () => {
    model("Ж/д выгоднее, итого 1 173 127 ₸.");
    const res = await R.jol.POST(
      postReq("http://localhost/api/ai/jol", { question: "Что выбрать?", context, template: "" }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(false);
    expect(data.text).toBeNull();
  });
});

/* ─────────────────── /api/ai/explain ─────────────────── */

describe("ai/explain: развилка кодов в двух предложениях", () => {
  test("ответ без новых цифр доезжает, промпт несёт факты каталога", async () => {
    model(
      "Первый код честный: трикотаж из Иу — дешёвый фрахт закрывает разницу, ставка не зависит от настроения брокера.",
    );
    const res = await R.explain.POST(
      postReq("http://localhost/api/ai/explain", {
        shipment: storyToShipment(getStory("hoodies")!),
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(true);
    expect(data.text).toContain("трикотаж");

    const lastCall = chatMock.calls[chatMock.calls.length - 1];
    const userMsg = lastCall.find((m) => m.role === "user")!.content;
    expect(userMsg).toContain("ставка —");
    expect(userMsg).toContain("Почему первый код честный выбор");
  });

  test("модель добавила свою цифру — отказ, клиент остаётся на шаблоне движка", async () => {
    model("Экономия 123 456 ₸ — берите первый код.");
    const res = await R.explain.POST(
      postReq("http://localhost/api/ai/explain", {
        shipment: storyToShipment(getStory("hoodies")!),
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(false);
    expect(data.text).toBeNull();
  });

  test("модель молчит — отказ", async () => {
    model(null);
    const res = await R.explain.POST(
      postReq("http://localhost/api/ai/explain", {
        shipment: storyToShipment(getStory("hoodies")!),
      }),
    );
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.ok).toBe(false);
    expect(data.text).toBeNull();
  });
});

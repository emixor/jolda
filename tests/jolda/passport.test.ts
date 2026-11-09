/**
 * Паспорт груза: хеш-цепочка как доказательство.
 * - canonicalJson: канонизация — порядок ключей не важен, массивы важны;
 * - verifyChain: свежая цепочка цела; правка payload задним числом,
 *   дыра в нумерации и разрыв сшивки ловятся с точным seq и причиной;
 * - passportExport: JSON для оффлайн-проверки с событиями и инструкцией;
 * - детерминизм: одинаковый вход → одинаковый SHA-256.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "crypto";
import {
  canonicalJson,
  computeEventHash,
  nextEvent,
  verifyChain,
  passportExport,
  GENESIS_HASH,
  type PassportEvent,
} from "@/engine/passport";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Свежая цепочка из n событий (фиксированные даты — только в тестах). */
function buildChain(n: number): PassportEvent[] {
  const events: PassportEvent[] = [];
  for (let i = 0; i < n; i++) {
    events.push(
      nextEvent(
        events,
        "NOTE",
        { i, text: `событие ${i + 1}` },
        new Date(Date.UTC(2026, 10, 9, 10, i)).toISOString(),
        sha256,
      ),
    );
  }
  return events;
}

describe("passport: canonicalJson", () => {
  test("порядок ключей не влияет на каноническую строку", () => {
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
    expect(canonicalJson({ a: 1, b: 2 })).toBe('{"a":1,"b":2}');
  });

  test("вложенные объекты сортируются рекурсивно", () => {
    const one = canonicalJson({ z: { y: 2, x: 1 }, a: 0 });
    const two = canonicalJson({ a: 0, z: { x: 1, y: 2 } });
    expect(one).toBe(two);
    expect(one).toBe('{"a":0,"z":{"x":1,"y":2}}');
  });

  test("массивы сохраняют порядок — это данные, не словарь", () => {
    expect(canonicalJson({ list: [3, 1, 2] })).toBe('{"list":[3,1,2]}');
    expect(canonicalJson({ list: [1, 2, 3] })).not.toBe(canonicalJson({ list: [3, 2, 1] }));
  });

  test("undefined-значения выбрасываются", () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });
});

describe("passport: verifyChain", () => {
  test("свежая цепочка из 3 событий цела, голова = хеш последнего", () => {
    const chain = buildChain(3);
    const v = verifyChain(chain, sha256);
    expect(v.intact).toBe(true);
    expect(v.length).toBe(3);
    expect(v.headHash).toBe(chain[2].hash);
    expect(v.firstBreakSeq).toBeNull();
    expect(v.breakReasonRu).toBeNull();
  });

  test("первое событие сшито с генезисом, seq с единицы", () => {
    const chain = buildChain(1);
    expect(chain[0].seq).toBe(1);
    expect(chain[0].prevHash).toBe(GENESIS_HASH);
    expect(verifyChain(chain, sha256).intact).toBe(true);
  });

  test("правка payload события 2 ломает цепь на seq 2", () => {
    const chain = buildChain(3);
    chain[1] = {
      ...chain[1],
      payload: chain[1].payload + ',"x":"правка задним числом"',
    };
    const v = verifyChain(chain, sha256);
    expect(v.intact).toBe(false);
    expect(v.firstBreakSeq).toBe(2);
    expect(v.breakReasonRu).toMatch(/[Хх]еш|сшито/);
  });

  test("дыра в нумерации: ожидали 2, нашли 3", () => {
    const chain = buildChain(3);
    const withHole = [chain[0], chain[2]]; // событие 2 «удалили» из базы
    const v = verifyChain(withHole, sha256);
    expect(v.intact).toBe(false);
    expect(v.firstBreakSeq).toBe(3);
    expect(v.breakReasonRu).toContain("нумерация");
  });

  test("разрыв сшивки: prevHash события 3 не сходится", () => {
    const chain = buildChain(3);
    const torn = chain.map((e, i) =>
      i === 2 ? { ...e, prevHash: "f".repeat(64) } : e,
    );
    const v = verifyChain(torn, sha256);
    expect(v.intact).toBe(false);
    expect(v.firstBreakSeq).toBe(3);
    expect(v.breakReasonRu).toContain("не сшито");
  });

  test("пустая цепочка цела: длина 0, головы нет", () => {
    const v = verifyChain([], sha256);
    expect(v.intact).toBe(true);
    expect(v.length).toBe(0);
    expect(v.headHash).toBeNull();
    expect(v.firstBreakSeq).toBeNull();
  });
});

describe("passport: export & determinism", () => {
  test("passportExport — валидный JSON с событиями, головой и инструкцией", () => {
    const chain = buildChain(3);
    const parsed = JSON.parse(
      passportExport("J-TEST01", chain, "sig-abcdef") as string,
    ) as {
      joldaPassport: string;
      promisePublicId: string;
      headHash: string | null;
      headSignature: string | null;
      note: string;
      events: PassportEvent[];
    };
    expect(parsed.joldaPassport).toBe("1.0");
    expect(parsed.promisePublicId).toBe("J-TEST01");
    expect(parsed.events).toHaveLength(3);
    expect(parsed.headHash).toBe(chain[2].hash);
    expect(parsed.headSignature).toBe("sig-abcdef");
    expect(parsed.note.length).toBeGreaterThan(20);
  });

  test("экспорт пустой цепочки: головы нет, подпись не теряется", () => {
    const parsed = JSON.parse(passportExport("J-EMPTY1", [], null) as string) as {
      headHash: string | null;
      events: PassportEvent[];
    };
    expect(parsed.headHash).toBeNull();
    expect(parsed.events).toHaveLength(0);
  });

  test("детерминизм: одинаковый вход — одинаковый хеш дважды", () => {
    const base = {
      seq: 1,
      type: "NOTE",
      payload: '{"text":"тест"}',
      prevHash: "",
      createdAtIso: "2026-11-09T10:00:00.000Z",
    };
    const h1 = computeEventHash(base, sha256);
    const h2 = computeEventHash({ ...base }, sha256);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  test("канонизация делает хеш нечувствительным к порядку ключей payload", () => {
    const t = "2026-11-09T10:00:00.000Z";
    const one = nextEvent([], "NOTE", { a: 1, b: 2 }, t, sha256);
    const two = nextEvent([], "NOTE", { b: 2, a: 1 }, t, sha256);
    expect(one.hash).toBe(two.hash);
    // но другой payload — другой хеш
    const three = nextEvent([], "NOTE", { a: 1, b: 3 }, t, sha256);
    expect(three.hash).not.toBe(one.hash);
  });
});

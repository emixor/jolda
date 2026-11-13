/**
 * GET /api — индекс API: единственный маршрут без собственного теста.
 * Жюри, открывшее /api, видит честную карту дверей; проверяем, что карта
 * не врёт: методы/пути/описания на месте, внутренней кухни в ней нет.
 *
 * Без БД: маршрут чистый, только NextResponse.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";

type RootRoute = typeof import("@/app/api/route");
let R: RootRoute;

// Маршрут подтягивается динамически — единый паттерн сьюта.
beforeAll(async () => {
  R = await import("@/app/api/route");
});

interface EndpointEntry {
  method: string;
  path: string;
  description?: string;
  auth?: string;
}

function getReq(): NextRequest {
  return new NextRequest("http://localhost/api", { method: "GET" });
}

describe("api: / — индекс API (лицо для жюри)", () => {
  test("GET: ok, имя, дисклеймер и карта эндпоинтов", async () => {
    const res = await R.GET(getReq());
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      name: string;
      note: string;
      endpoints: EndpointEntry[];
    };
    expect(data.ok).toBe(true);
    expect(data.name).toBe("JOLDA API");
    expect(data.note).toContain("Информационная оценка");
    expect(data.note).toContain("не юридическая");

    expect(Array.isArray(data.endpoints)).toBe(true);
    expect(data.endpoints.length).toBeGreaterThanOrEqual(5);
    for (const e of data.endpoints) {
      expect(typeof e.method).toBe("string");
      expect(e.path.startsWith("/api/")).toBe(true);
      expect((e.description ?? "").length).toBeGreaterThan(10);
    }
  });

  test("карта честная: обещания — только по ссылке, вскрытия и AI описаны", async () => {
    const res = await R.GET(getReq());
    const data = (await res.json()) as { endpoints: EndpointEntry[] };

    // публичного СПИСКА обещаний нет: GET возможен только по ссылке с id,
    // запись (POST /api/promises) — не чтение чужих коммерческих данных.
    const promiseGets = data.endpoints.filter(
      (e) => e.path.includes("/api/promises") && e.method.toUpperCase().includes("GET"),
    );
    expect(promiseGets.length).toBe(1);
    expect(promiseGets[0].path).toContain("{publicId}");
    expect(promiseGets[0].auth).toContain("ссылка");

    // остальные двери на месте
    const paths = data.endpoints.map((e) => e.path);
    expect(paths.some((p) => p.includes("/api/autopsies"))).toBe(true);
    expect(paths.some((p) => p.includes("/api/ai/"))).toBe(true);
    expect(paths.some((p) => p.includes("/api/reports"))).toBe(true);
  });

  test("в индексе нет внутренней кухни: полки, маржи, ключи", async () => {
    const res = await R.GET(getReq());
    const raw = JSON.stringify(await res.json()).toLowerCase();
    for (const leak of ["shelfcost", "margin", "apikey", "api_key", "secret"]) {
      expect(raw.includes(leak)).toBe(false);
    }
  });

  test("только чтение: POST/PUT/DELETE на /api не существует", () => {
    const mod = R as unknown as Record<string, unknown>;
    expect(mod.POST).toBeUndefined();
    expect(mod.PUT).toBeUndefined();
    expect(mod.DELETE).toBeUndefined();
  });
});

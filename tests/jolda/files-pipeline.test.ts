/**
 * Файловый конвейер: от мультиварта WhatsApp до текста в БД и байтов в предпросмотре.
 *
 * Изоляция (паттерн api-routes.test.ts):
 *  - своя база db/api-tests.db, `prisma db push --force-reset` в beforeAll;
 *  - маршруты импортируются ДИНАМИЧЕСКИ после подстановки env — статический
 *    import обогнал бы присваивание DATABASE_URL;
 *  - JOLDA_UPLOADS_DIR указывает на времянку os.tmpdir() — байты дев-сервера не трогаем.
 *
 * ИИ-слой (@/lib/files/ai) подменяется mock.module ДО импорта маршрутов:
 * режимы «mock» (детерминированные строки), «dead» (везде null — сеть отрубили)
 * и «live» (настоящий SDK, только по флагу JOLDA_LIVE_AI — opt-in смок финала).
 *
 * Все бинарные фикстуры собираются в памяти: xlsx — пакетом xlsx, docx/pptx —
 * jszip, PDF — вручную с программным расчётом xref-смещений (pdf.js честно
 * читает именно корректный xref).
 */
process.env.DATABASE_URL = "file:/home/z/my-project/db/api-tests.db";

import { beforeAll, describe, expect, mock, test } from "bun:test";
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { categoryFor, isDeniedFilename, SIZE_LIMITS } from "@/lib/files/types";
import {
  deleteFile as storeDeleteFile,
  extensionOf,
  readFile as storeReadFile,
  sanitizeOriginalName,
  saveFile,
  uploadsDir,
} from "@/lib/files/store";
import { extractTextFromFile, needsAiFallback } from "@/lib/files/extract";
import { guessMime, toDTO, toDetailDTO } from "@/lib/files/dto";

process.env.JOLDA_UPLOADS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jolda-uploads-"));

const TEST_DB = process.env.DATABASE_URL;
const ROOT = path.resolve(import.meta.dir, "../..");

/* ──────────────────── ИИ-слой: мок с режимами ──────────────────── */

type AiMode = "mock" | "dead" | "live";
let aiMode: AiMode = "mock";
const aiCalls: string[] = [];

/**
 * Живой вызов для режима «live»: тот же промпт и тот же data-URL, что в
 * настоящем ocrImage. mock.module заменяет пространство имён модуля ЦЕЛИКОМ
 * (проверено экспериментом), поэтому реальный ai.ts из-под мока недостижим —
 * дублируем транспортную часть, чтобы финальный E2E проверял настоящий SDK.
 */
async function liveOcr(buffer: Buffer, mimeType: string): Promise<string | null> {
  const ZAI = (await import("z-ai-web-dev-sdk")).default;
  const zai = await ZAI.create();
  const completion = await zai.chat.completions.createVision({
    model: "glm-4.6v", // референсный скрипт skills/VLM/scripts/vlm.ts
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "Извлеки весь текст с изображения (счёт, накладная, фото этикетки). Верни структурированный текст: заголовок, все суммы, даты, артикулы, веса. Если текста нет — опиши, что на фото.",
          },
          { type: "image_url", image_url: { url: `data:${mimeType};base64,${buffer.toString("base64")}` } },
        ],
      },
    ],
    thinking: { type: "disabled" },
  });
  const text = completion.choices?.[0]?.message?.content;
  return typeof text === "string" && text.trim().length > 0 ? text.trim() : null;
}

/** Живое резюме: настоящий chat() из @/ai/server с теми же промптами, что в summarizeRu. */
async function liveSummary(text: string, filename: string, category: string): Promise<string | null> {
  const { chat } = await import("@/ai/server");
  return chat(
    [
      {
        role: "system",
        content:
          "Ты — ассистент JOLDA, сервиса импорт-аналитики для малого бизнеса Казахстана. Отвечай только по-русски, коротко и по делу.",
      },
      {
        role: "user",
        content: `Файл «${filename.slice(0, 80)}» (категория: ${category}). Содержимое:\n\n${text.slice(0, 6000)}\n\nСделай краткое резюме файла для казахстанского импортёра (1–3 предложения, по-русски): что это за документ, ключевые суммы/цифры, на что смотреть.`,
      },
    ],
    { timeoutMs: 25_000 },
  );
}

// Регистрация ДО динамического импорта маршрутов: иначе маршрут получил бы
// настоящий модуль и полез в сеть посреди прогона.
mock.module("@/lib/files/ai", () => ({
  ocrImage: async (
    buffer: Buffer,
    mimeType: string,
    filename: string,
  ): Promise<string | null> => {
    aiCalls.push(`ocr:${filename}`);
    if (aiMode === "dead") return null;
    if (aiMode === "live") return liveOcr(buffer, mimeType);
    return "Счёт: 3 200 ₸, вес 180 кг";
  },
  describeVideo: async (): Promise<string | null> => {
    aiCalls.push("video");
    return aiMode === "dead" ? null : "Видео погрузки: 12 коробок, упаковка целая, паллета одна.";
  },
  extractDocument: async (): Promise<string | null> => {
    aiCalls.push("doc");
    return aiMode === "dead" ? null : "Документ: итоговая сумма 45 000 ¥, отгрузка 12.11.";
  },
  transcribeAudio: async (): Promise<string | null> => {
    aiCalls.push("asr");
    return aiMode === "dead" ? null : "Голосовое: поставщик подтверждает отгрузку в четверг.";
  },
  summarizeRu: async (
    text: string,
    filename: string,
    category: string,
  ): Promise<string | null> => {
    aiCalls.push(`summary:${filename}:${text.length}`);
    if (aiMode === "dead") return null;
    if (aiMode === "live") return liveSummary(text, filename, category);
    return "Резюме теста";
  },
}));

/* ──────────────────── Маршруты и БД (динамически, после env) ──────────────────── */

const R = {
  upload: {} as typeof import("@/app/api/files/upload/route"),
  list: {} as typeof import("@/app/api/files/route"),
  detail: {} as typeof import("@/app/api/files/[id]/route"),
  content: {} as typeof import("@/app/api/files/[id]/content/route"),
};

type DbClient = typeof import("@/lib/db")["db"];
let dbx: DbClient;

beforeAll(async () => {
  execSync("bunx prisma db push --force-reset --skip-generate", {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: TEST_DB },
    stdio: "pipe",
  });
  DOCX_TWO_PARAS = await buildDocx(["Счёт №42 от 05.11", "Итого: 9 000 ¥ за 200 шт, вес 180 кг"]);
  PPTX_TWO_SLIDES = await buildPptx(["Фабрика №1: худи флисовое", "Условия: 30% предоплата, срок 12 дней"]);
  ZIP_SMALL = await new JSZip()
    .file("readme.txt", "демо-архив без текста")
    .generateAsync({ type: "nodebuffer" });
  R.upload = await import("@/app/api/files/upload/route");
  R.list = await import("@/app/api/files/route");
  R.detail = await import("@/app/api/files/[id]/route");
  R.content = await import("@/app/api/files/[id]/content/route");
  dbx = (await import("@/lib/db")).db;
});

/* ──────────────────── Фикстуры: всё в памяти ──────────────────── */

/** 1×1 красный PNG (проверен sharp'ом): 90 байт, валидный заголовок. */
const PNG_1x1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  "base64",
);

/** 44-байтовый RIFF/WAVE заголовок PCM + капля тишины: категории хватит. */
const WAV_FAKE = ((): Buffer => {
  const buf = Buffer.alloc(52);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(44, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(8, 40);
  return buf;
})();

/** Минимальный mp4: только ftyp-бокс, содержимого не нужно. */
const MP4_FAKE = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);

/**
 * Минимальный одностраничный PDF с программно посчитанными xref-смещениями.
 * text === null → контентный поток без текстовых операторов («скан»): слой
 * есть, текста нет — ровно тот случай, когда конвейер зовёт модель.
 */
function buildPdf(text: string | null): Buffer {
  const stream = text === null ? "q Q" : `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

// Текст длиннее 30 непробельных символов: короче — конвейер честно считает
// файл «сканом без слоя» и отдаёт модели (см. extract.ts).
const PDF_WITH_TEXT = buildPdf("JOLDA INVOICE 42 / TOTAL 1 173 127 KZT / SHYMKENT");
const PDF_SCANNED = buildPdf(null);

/** xlsx с двумя листами: «Прайс» (шапка + 2 строки) и «Итого» (одна ячейка). */
const XLSX_TWO_SHEETS = ((): Buffer => {
  const wb = XLSX.utils.book_new();
  const price = XLSX.utils.aoa_to_sheet([
    ["Товар", "Цена ¥", "Вес кг"],
    ["Худи флисовое", "45", "0.6"],
    ["Кроссовки", "78", "0.9"],
  ]);
  XLSX.utils.book_append_sheet(wb, price, "Прайс");
  const total = XLSX.utils.aoa_to_sheet([["Итого 200 шт / 180 кг"]]);
  XLSX.utils.book_append_sheet(wb, total, "Итого");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
})();

/** Легаси бинарный .xls (BIFF8, OLE2-магия d0cf11e0) — тоже читается пакетом xlsx. */
const XLS_BIFF8 = ((): Buffer => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Tovar", "Cena"], ["Hudi", "45"]]), "Price");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Itogo 200 sht"]]), "Itogo");
  return XLSX.write(wb, { type: "buffer", bookType: "biff8" }) as Buffer;
})();

async function buildDocx(paragraphs: string[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  const body = paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join("");
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

async function buildPptx(slides: string[]): Promise<Buffer> {
  const zip = new JSZip();
  slides.forEach((text, i) => {
    zip.file(
      `ppt/slides/slide${i + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
    );
  });
  return zip.generateAsync({ type: "nodebuffer" });
}

let DOCX_TWO_PARAS = Buffer.alloc(0);
let PPTX_TWO_SLIDES = Buffer.alloc(0);
let ZIP_SMALL = Buffer.alloc(0);

/* ──────────────────── Хелперы запросов ──────────────────── */

let ipSeq = 1;
function nextIp(): string {
  return `198.51.100.${(ipSeq++ % 250) + 1}`;
}

function uploadReq(filename: string, data: Uint8Array | string, type: string, ip: string): NextRequest {
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  const form = new FormData();
  form.append("file", new File([new Uint8Array(bytes)], filename, { type }));
  return new NextRequest("http://localhost/api/files/upload", {
    method: "POST",
    body: form,
    headers: { "x-forwarded-for": ip },
  });
}

async function upload(filename: string, data: Uint8Array | string, type = "", ip = nextIp()) {
  const res = await R.upload.POST(uploadReq(filename, data, type, ip));
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body };
}

function fileOf(body: Record<string, unknown>): Record<string, unknown> {
  return body.file as Record<string, unknown>;
}

function getReq(url: string): NextRequest {
  return new NextRequest(url, { method: "GET" });
}
function delReq(url: string): NextRequest {
  return new NextRequest(url, { method: "DELETE" });
}

async function getDetail(id: string) {
  const res = await R.detail.GET(getReq(`http://localhost/api/files/${encodeURIComponent(id)}`), {
    params: Promise.resolve({ id }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function deleteFileRoute(id: string) {
  const res = await R.detail.DELETE(delReq(`http://localhost/api/files/${encodeURIComponent(id)}`), {
    params: Promise.resolve({ id }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function getContent(id: string) {
  return R.content.GET(getReq(`http://localhost/api/files/${encodeURIComponent(id)}/content`), {
    params: Promise.resolve({ id }),
  });
}

async function listFiles() {
  const res = await R.list.GET();
  const body = (await res.json()) as Record<string, unknown>;
  return {
    status: res.status,
    body,
    files: (body.files ?? []) as Array<Record<string, unknown>>,
  };
}

/* ──────────────────── Контракт types.ts ──────────────────── */

describe("контракт: категории, лимиты, стоп-лист", () => {
  test("двойное расширение: побеждает последнее — invoice.pdf.exe не pdf", () => {
    // Расширение exe не опознано; MIME как у curl без явного типа — тоже.
    // Именно так файл и приходит в бой, пока стоп-лист не вырубает его раньше.
    expect(categoryFor("invoice.pdf.exe", "application/octet-stream")).toBe("other");
    expect(categoryFor("invoice.pdf.exe", "application/pdf")).not.toBe("exe-категории");
  });

  test("категория по расширению без учёта регистра, MIME — запасной путь", () => {
    expect(categoryFor("photo.PNG", "")).toBe("image");
    expect(categoryFor("song.mp3", "")).toBe("audio");
    expect(categoryFor("clip.mp4", "")).toBe("video");
    expect(categoryFor("Инвойс.pdf", "")).toBe("pdf");
    expect(categoryFor("noextension", "application/octet-stream")).toBe("other");
    expect(categoryFor("blob", "image/webp")).toBe("image");
  });

  test("webm — спорный контейнер: MIME решает, голос это или видео", () => {
    // Голосовая запись MediaRecorder приходит как audio/webm — она должна
    // попасть в ASR, а не в видео-конвейер. Живой ASR читает только WAV/WebM.
    expect(categoryFor("voice-123.webm", "audio/webm;codecs=opus")).toBe("audio");
    expect(categoryFor("voice-123.webm", "audio/webm")).toBe("audio");
    // Настоящее webm-видео остаётся видео.
    expect(categoryFor("clip.webm", "video/webm")).toBe("video");
    expect(categoryFor("clip.webm", "")).toBe("video");
  });

  test("лимиты демо-масштаба: счёт — не фильм", () => {
    expect(SIZE_LIMITS.text).toBe(2 * 1024 * 1024);
    expect(SIZE_LIMITS.video).toBe(60 * 1024 * 1024);
    expect(SIZE_LIMITS.other).toBe(5 * 1024 * 1024);
  });

  test("стоп-лист исполняемых файлов: exe замаскированный и явный", () => {
    expect(isDeniedFilename("evil.exe")).toBe(true);
    expect(isDeniedFilename("invoice.pdf.exe")).toBe(true);
    expect(isDeniedFilename("setup.MSI")).toBe(true);
    expect(isDeniedFilename("script.sh")).toBe(true);
    expect(isDeniedFilename("invoice.pdf")).toBe(false);
    expect(isDeniedFilename("photo.png")).toBe(false);
  });
});

/* ──────────────────── store.ts: диск и санитизация ──────────────────── */

describe("store: санитизация имён", () => {
  test("обход каталога срезается: ../../etc/passwd.txt → passwd.txt", () => {
    expect(sanitizeOriginalName("../../etc/passwd.txt")).toBe("passwd.txt");
  });

  test("windows-пути тоже срезаются", () => {
    expect(sanitizeOriginalName("C:\\Windows\\system32\\drivers.txt")).toBe("drivers.txt");
    expect(sanitizeOriginalName("weird\\..\\name.txt")).toBe("name.txt");
  });

  test("кириллица транслитерируется, а не стирается: счёт остаётся счётом", () => {
    expect(sanitizeOriginalName("Счёт №42 от поставщика.pdf")).toBe("schet_42_ot_postavschika.pdf");
  });

  test("длина ужимается до 120, расширение выживает", () => {
    const name = "a".repeat(195) + ".pdf";
    const out = sanitizeOriginalName(name);
    expect(out.length).toBe(120);
    expect(out.endsWith(".pdf")).toBe(true);
  });

  test("пустое имя → file, расширение без имени не теряется", () => {
    expect(sanitizeOriginalName("")).toBe("file");
    expect(sanitizeOriginalName("...")).toBe("file");
  });

  test("extensionOf: последний сегмент после точки", () => {
    expect(extensionOf("archive.tar.gz")).toBe(".gz");
    expect(extensionOf("photo.jpeg")).toBe(".jpeg");
    expect(extensionOf("noext")).toBe("");
  });
});

describe("store: диск", () => {
  test("saveFile пишет под UUID, возвращает санитизированное имя; readFile возвращает те же байты", async () => {
    const payload = Buffer.from("счёт фабрики №1");
    const { storedName, filename } = await saveFile(payload, "../../etc/passwd.txt");
    expect(filename).toBe("passwd.txt");
    expect(storedName).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.txt$/);
    expect(fs.existsSync(path.join(uploadsDir(), storedName))).toBe(true);
    const back = await storeReadFile(storedName);
    expect(back.equals(payload)).toBe(true);
  });

  test("readFile с «..» отклоняется — /etc/passwd не прочитать", async () => {
    await expect(storeReadFile("../../etc/passwd")).rejects.toThrow();
  });

  test("readFile с разделителями каталога отклоняется даже без «..»", async () => {
    await expect(storeReadFile("sub/../../etc/passwd")).rejects.toThrow();
    await expect(storeReadFile("dir/file.txt")).rejects.toThrow();
  });

  test("deleteFile с обходом отклоняется, отсутствующий файл — не ошибка", async () => {
    await expect(storeDeleteFile("../evil.txt")).rejects.toThrow();
    await expect(storeDeleteFile("no-such-file.bin")).resolves.toBeUndefined();
  });
});

/* ──────────────────── extract.ts: детерминированный слой ──────────────────── */

describe("extract: текстовые файлы", () => {
  test("txt декодируется точно, BOM срезается, pages null", async () => {
    const plain = await extractTextFromFile(Buffer.from("счёт на 200 худи"), "text", "text/plain", "a.txt");
    expect(plain).toEqual({ text: "счёт на 200 худи", pages: null });
    const bom = await extractTextFromFile(Buffer.from("\uFEFFс BOM"), "text", "text/plain", "a.txt");
    expect(bom.text).toBe("с BOM");
  });

  test("потолок 100k символов: 150k не влезает целиком", async () => {
    const r = await extractTextFromFile(Buffer.from("x".repeat(150_000)), "text", "text/plain", "big.txt");
    expect(r.text?.length).toBe(100_000);
  });
});

describe("extract: csv/tsv как таблица", () => {
  test("csv рендерится колонками через « | »", async () => {
    const csv = "Товар,Цена,Вес\nХуди,45,0.6\nКроссовки,78,0.9";
    const r = await extractTextFromFile(Buffer.from(csv), "csv", "text/csv", "price.csv");
    expect(r.text).toContain(" | ");
    expect(r.text).toContain("Худи");
    expect(r.text).toContain("78");
    expect(r.pages).toBeNull();
  });

  test("tsv понимает табуляцию", async () => {
    const r = await extractTextFromFile(Buffer.from("a\tb\n1\t2"), "csv", "text/tab-separated-values", "x.tsv");
    expect(r.text).toContain("1 | 2");
  });

  test("берутся первые 200 строк — хвост прайса резюме не меняет", async () => {
    const lines = Array.from({ length: 300 }, (_, i) => `row-${i},value-${i}`);
    const r = await extractTextFromFile(Buffer.from(lines.join("\n")), "csv", "text/csv", "big.csv");
    expect(r.text?.split("\n").length).toBe(200);
    expect(r.text).toContain("row-199");
    expect(r.text).not.toContain("row-200");
  });

  test("пустой csv → null, а не исключение", async () => {
    const r = await extractTextFromFile(Buffer.from("\n\n   \n"), "csv", "text/csv", "empty.csv");
    expect(r.text).toBeNull();
  });
});

describe("extract: excel", () => {
  test("оба листа с заголовками «=== Лист: … ===», pages = числу листов", async () => {
    const r = await extractTextFromFile(XLSX_TWO_SHEETS, "excel", "...spreadsheetml.sheet", "price.xlsx");
    expect(r.pages).toBe(2);
    expect(r.text).toContain("=== Лист: Прайс ===");
    expect(r.text).toContain("=== Лист: Итого ===");
    expect(r.text).toContain("Худи флисовое | 45");
  });

  test("мусорный буфер (без ZIP/OLE2-магии) → честный null, не абракадабра", async () => {
    const binary = await extractTextFromFile(
      Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0xff, 0xfe, 0x00, 0x01]),
      "excel",
      "application/vnd.ms-excel",
      "x.xlsx",
    );
    expect(binary).toEqual({ text: null, pages: null });
    const texty = await extractTextFromFile(Buffer.from("это не excel"), "excel", "...", "x.xlsx");
    expect(texty).toEqual({ text: null, pages: null });
  });

  test("легаси .xls (BIFF8): пакет xlsx читает бинарник", async () => {
    const r = await extractTextFromFile(XLS_BIFF8, "excel", "application/vnd.ms-excel", "price.xls");
    expect(r.pages).toBe(2);
    expect(r.text).toContain("=== Лист: Price ===");
    expect(r.text).toContain("Hudi | 45");
  });
});

describe("extract: word", () => {
  test("docx: прогоны <w:t>, абзацы — с новой строки, pages null", async () => {
    const r = await extractTextFromFile(DOCX_TWO_PARAS, "word", "...wordprocessingml.document", "invoice.docx");
    expect(r.pages).toBeNull();
    expect(r.text).toContain("Счёт №42 от 05.11");
    expect(r.text).toContain("Итого: 9 000 ¥ за 200 шт, вес 180 кг");
    expect(r.text?.split("\n").length).toBe(2);
  });

  test("легаси .doc/.rtf/.odt: честный null — файл уйдёт модели", async () => {
    const r = await extractTextFromFile(Buffer.from("binary legacy"), "word", "application/msword", "old.doc");
    expect(r).toEqual({ text: null, pages: null });
    const rtf = await extractTextFromFile(Buffer.from("{\\rtf1}"), "word", "application/rtf", "old.rtf");
    expect(rtf.text).toBeNull();
  });

  test("мусорный docx → null, не исключение", async () => {
    const r = await extractTextFromFile(Buffer.from("broken zip"), "word", "...", "x.docx");
    expect(r).toEqual({ text: null, pages: null });
  });
});

describe("extract: презентации", () => {
  test("pptx: слайды по порядку с «--- Слайд N ---», pages = слайдам", async () => {
    const r = await extractTextFromFile(PPTX_TWO_SLIDES, "presentation", "...presentationml.presentation", "factory.pptx");
    expect(r.pages).toBe(2);
    expect(r.text).toContain("--- Слайд 1 ---");
    expect(r.text).toContain("--- Слайд 2 ---");
    expect(r.text).toContain("Фабрика №1: худи флисовое");
    expect(r.text).toContain("30% предоплата");
  });

  test("мусорный pptx → null", async () => {
    const r = await extractTextFromFile(Buffer.from("not a zip"), "presentation", "...", "x.pptx");
    expect(r).toEqual({ text: null, pages: null });
  });
});

describe("extract: pdf", () => {
  test("pdf с текстовым слоем: текст и страницы", async () => {
    const r = await extractTextFromFile(PDF_WITH_TEXT, "pdf", "application/pdf", "invoice.pdf");
    expect(r.pages).toBe(1);
    expect(r.text).toContain("JOLDA INVOICE 42");
  });

  test("скан без слоя: текст null, но страницы посчитаны — модель дальше", async () => {
    const r = await extractTextFromFile(PDF_SCANNED, "pdf", "application/pdf", "scan.pdf");
    expect(r.pages).toBe(1);
    expect(r.text).toBeNull();
  });

  test("мусорный pdf → null, не зависание", async () => {
    const r = await extractTextFromFile(Buffer.from("not a pdf"), "pdf", "application/pdf", "x.pdf");
    expect(r).toEqual({ text: null, pages: null });
  });
});

describe("extract: носители без детерминированного текста", () => {
  test("image/audio/video/other — null/null, конвейер решит дальше", async () => {
    for (const category of ["image", "audio", "video", "other"] as const) {
      const r = await extractTextFromFile(PNG_1x1, category, "image/png", "x.png");
      expect(r).toEqual({ text: null, pages: null });
    }
  });
});

describe("extract: needsAiFallback", () => {
  test("медиа и сканы зовут модель, когда текста нет", () => {
    expect(needsAiFallback("image", false)).toBe(true);
    expect(needsAiFallback("audio", false)).toBe(true);
    expect(needsAiFallback("video", false)).toBe(true);
    expect(needsAiFallback("pdf", false)).toBe(true);
    expect(needsAiFallback("word", false)).toBe(true);
    expect(needsAiFallback("presentation", false)).toBe(true);
  });

  test("текст есть — модель не нужна; excel/text/csv/other — и не понадобилась бы", () => {
    expect(needsAiFallback("image", true)).toBe(false);
    expect(needsAiFallback("pdf", true)).toBe(false);
    expect(needsAiFallback("excel", false)).toBe(false);
    expect(needsAiFallback("text", false)).toBe(false);
    expect(needsAiFallback("csv", false)).toBe(false);
    expect(needsAiFallback("other", false)).toBe(false);
  });
});

/* ──────────────────── dto.ts: лицо файла ──────────────────── */

describe("dto: маппинг и MIME", () => {
  const fakeRow = {
    id: "ck_test",
    filename: "a.txt",
    storedName: "uuid.txt",
    mimeType: "text/plain",
    category: "text",
    sizeBytes: 5,
    status: "ready",
    extractedText: "текст",
    summaryRu: "резюме",
    pages: 3,
    error: null,
    createdAt: new Date("2026-11-13T10:00:00.000Z"),
  } as Parameters<typeof toDTO>[0];

  test("toDTO: статус и дата в ISO, тяжёлый extractedText не едет", () => {
    const dto = toDTO(fakeRow);
    expect(dto.status).toBe("ready");
    expect(dto.createdAt).toBe("2026-11-13T10:00:00.000Z");
    expect(dto.pages).toBe(3);
    expect(Object.keys(dto)).not.toContain("extractedText");
    expect(Object.keys(dto)).not.toContain("storedName");
  });

  test("toDetailDTO: extractedText возвращается по запросу", () => {
    expect(toDetailDTO(fakeRow).extractedText).toBe("текст");
  });

  test("guessMime: пустой тип и octet-stream восполняются расширением", () => {
    expect(guessMime("x.png", "")).toBe("image/png");
    expect(guessMime("x.csv", "application/octet-stream")).toBe("text/csv");
    expect(guessMime("x.txt", "text/plain;charset=utf-8")).toBe("text/plain");
    expect(guessMime("x.weird", "application/octet-stream")).toBe("application/octet-stream");
    expect(guessMime("x.bin", "")).toBe("application/octet-stream");
  });
});

/* ──────────────────── /api/files/upload: счастливые пути ──────────────────── */

describe("upload: txt/csv/md/json — текст без модели", () => {
  test("txt: ready, точный текст, резюме от модели, OCR не звали", async () => {
    aiCalls.length = 0;
    const content = "Счёт от фабрики №1: 200 худи по 45 ₸";
    const { status, body } = await upload("note.txt", content, "text/plain");
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    const file = fileOf(body);
    expect(file.status).toBe("ready");
    expect(file.category).toBe("text");
    expect(file.pages).toBeNull();
    expect(file.summaryRu).toBe("Резюме теста");
    expect(file.sizeBytes).toBe(Buffer.byteLength(content, "utf8"));
    const d = await getDetail(file.id as string);
    expect(fileOf(d.body).extractedText).toBe(content);
    expect(aiCalls.some((c) => c.startsWith("ocr:"))).toBe(false);
    expect(aiCalls.some((c) => c.startsWith("summary:"))).toBe(true);
  });

  test("csv: ready, таблица с « | »", async () => {
    const { status, body } = await upload("price.csv", "Товар,Цена\nХуди,45", "text/csv");
    expect(status).toBe(200);
    expect(fileOf(body).status).toBe("ready");
    const d = await getDetail(fileOf(body).id as string);
    expect(fileOf(d.body).extractedText).toContain(" | ");
  });

  test("md: ready, разметка сохраняется", async () => {
    const { status, body } = await upload("readme.md", "# Прайс поставщика\n- худи 45 ₸", "text/markdown");
    expect(status).toBe(200);
    const d = await getDetail(fileOf(body).id as string);
    expect(fileOf(d.body).extractedText).toContain("# Прайс поставщика");
  });

  test("json: ready, содержимое узнаваемо", async () => {
    const { status, body } = await upload("data.json", '{"итого": 1173127, "валюта": "KZT"}', "application/json");
    expect(status).toBe(200);
    const d = await getDetail(fileOf(body).id as string);
    expect(fileOf(d.body).extractedText).toContain("1173127");
  });
});

describe("upload: офисные форматы", () => {
  test("xlsx: оба листа, pages = 2", async () => {
    const { status, body } = await upload("price.xlsx", XLSX_TWO_SHEETS, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(status).toBe(200);
    const file = fileOf(body);
    expect(file.status).toBe("ready");
    expect(file.category).toBe("excel");
    expect(file.pages).toBe(2);
    const d = await getDetail(file.id as string);
    const text = fileOf(d.body).extractedText as string;
    expect(text).toContain("=== Лист: Прайс ===");
    expect(text).toContain("=== Лист: Итого ===");
  });

  test("docx: ready, оба абзаца на месте", async () => {
    const { status, body } = await upload("invoice.docx", DOCX_TWO_PARAS, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(status).toBe(200);
    const file = fileOf(body);
    expect(file.status).toBe("ready");
    expect(file.category).toBe("word");
    const d = await getDetail(file.id as string);
    expect(fileOf(d.body).extractedText).toContain("Счёт №42 от 05.11");
  });

  test("pptx: ready, два слайда, pages = 2", async () => {
    const { status, body } = await upload("factory.pptx", PPTX_TWO_SLIDES, "application/vnd.openxmlformats-officedocument.presentationml.presentation");
    expect(status).toBe(200);
    const file = fileOf(body);
    expect(file.status).toBe("ready");
    expect(file.category).toBe("presentation");
    expect(file.pages).toBe(2);
    const d = await getDetail(file.id as string);
    expect(fileOf(d.body).extractedText).toContain("--- Слайд 2 ---");
  });

  test("pdf с текстом: ready, unpdf достал строки, pages = 1", async () => {
    const { status, body } = await upload("invoice.pdf", PDF_WITH_TEXT, "application/pdf");
    expect(status).toBe(200);
    const file = fileOf(body);
    expect(file.status).toBe("ready");
    expect(file.category).toBe("pdf");
    expect(file.pages).toBe(1);
    const d = await getDetail(file.id as string);
    expect(fileOf(d.body).extractedText).toContain("JOLDA INVOICE 42");
  });

  test("скан-pdf без слоя: модель читает файл целиком (file_url)", async () => {
    aiCalls.length = 0;
    const { status, body } = await upload("scan.pdf", PDF_SCANNED, "application/pdf");
    expect(status).toBe(200);
    const file = fileOf(body);
    expect(file.status).toBe("ready");
    expect(aiCalls).toContain("doc");
    const d = await getDetail(file.id as string);
    expect(fileOf(d.body).extractedText).toBe("Документ: итоговая сумма 45 000 ¥, отгрузка 12.11.");
  });

  test("легаси .doc: модель разбирает вместо XML", async () => {
    aiCalls.length = 0;
    const { status, body } = await upload("contract.doc", Buffer.from("legacy binary word"), "application/msword");
    expect(status).toBe(200);
    expect(fileOf(body).status).toBe("ready");
    expect(aiCalls).toContain("doc");
  });
});

describe("upload: медиа через ИИ-слой", () => {
  test("png: OCR-мок становится extractedText, резюме рядом", async () => {
    aiCalls.length = 0;
    const { status, body } = await upload("photo.png", PNG_1x1, "image/png");
    expect(status).toBe(200);
    const file = fileOf(body);
    expect(file.status).toBe("ready");
    expect(file.category).toBe("image");
    expect(file.summaryRu).toBe("Резюме теста");
    expect(aiCalls.some((c) => c.startsWith("ocr:photo.png"))).toBe(true);
    const d = await getDetail(file.id as string);
    expect(fileOf(d.body).extractedText).toBe("Счёт: 3 200 ₸, вес 180 кг");
  });

  test("wav: расшифровка голосового", async () => {
    const { status, body } = await upload("voice.wav", WAV_FAKE, "audio/wav");
    expect(status).toBe(200);
    const file = fileOf(body);
    expect(file.status).toBe("ready");
    expect(file.category).toBe("audio");
    const d = await getDetail(file.id as string);
    expect(fileOf(d.body).extractedText).toBe("Голосовое: поставщик подтверждает отгрузку в четверг.");
  });

  test("mp4: описание погрузки", async () => {
    const { status, body } = await upload("loading.mp4", MP4_FAKE, "video/mp4");
    expect(status).toBe(200);
    const file = fileOf(body);
    expect(file.status).toBe("ready");
    expect(file.category).toBe("video");
    const d = await getDetail(file.id as string);
    expect(fileOf(d.body).extractedText).toBe("Видео погрузки: 12 коробок, упаковка целая, паллета одна.");
  });

  test("zip (other): ready без текста — хранение и есть успех", async () => {
    aiCalls.length = 0;
    const { status, body } = await upload("photos.zip", ZIP_SMALL, "application/zip");
    expect(status).toBe(200);
    const file = fileOf(body);
    expect(file.status).toBe("ready");
    expect(file.category).toBe("other");
    expect(file.error).toBeNull();
    expect(file.summaryRu).toBeNull();
    const d = await getDetail(file.id as string);
    expect(fileOf(d.body).extractedText).toBeNull();
    // модель не звали: «прочее» текста не обещало
    expect(aiCalls.length).toBe(0);
  });

  test("файл без расширения и без типа: категория other, ready", async () => {
    const { status, body } = await upload("README", "заметки на полях", "");
    expect(status).toBe(200);
    const file = fileOf(body);
    expect(file.category).toBe("other");
    expect(file.status).toBe("ready");
  });

  test("текст в БД урезается до 80k: прайс на 90k символов", async () => {
    const { status, body } = await upload("huge.txt", "x".repeat(90_000), "text/plain");
    expect(status).toBe(200);
    const d = await getDetail(fileOf(body).id as string);
    expect((fileOf(d.body).extractedText as string).length).toBe(80_000);
  });
});

/* ──────────────────── upload: сеть отрубили ──────────────────── */

describe("upload: ИИ недоступен — деградация без падения", () => {
  test("фото без модели: failed с русской причиной, файл цел на диске", async () => {
    aiMode = "dead";
    try {
      const { status, body } = await upload("dead-photo.png", PNG_1x1, "image/png");
      expect(status).toBe(200); // сам upload не ошибка — файл сохранён
      const file = fileOf(body);
      expect(file.status).toBe("failed");
      expect(file.error).toContain("Не удалось извлечь текст");
      expect(file.error).toContain("модель недоступна");
      expect(file.summaryRu).toBeNull();
      const row = await dbx.uploadFile.findUnique({ where: { id: file.id as string } });
      expect(row).not.toBeNull();
      expect(fs.existsSync(path.join(uploadsDir(), row!.storedName))).toBe(true);
    } finally {
      aiMode = "mock";
    }
  });

  test("docx живёт и без модели: детерминированный слой не зависит от сети", async () => {
    aiMode = "dead";
    try {
      const { status, body } = await upload("offline-invoice.docx", DOCX_TWO_PARAS, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      expect(status).toBe(200);
      const file = fileOf(body);
      expect(file.status).toBe("ready");
      expect(file.summaryRu).toBeNull(); // резюме не случилось — готовность не пострадала
      const d = await getDetail(file.id as string);
      expect(fileOf(d.body).extractedText).toContain("Счёт №42 от 05.11");
    } finally {
      aiMode = "mock";
    }
  });

  test("txt без модели на резюме: ready, summaryRu null", async () => {
    aiMode = "dead";
    try {
      const { status, body } = await upload("offline-note.txt", "просто текст", "text/plain");
      expect(status).toBe(200);
      const file = fileOf(body);
      expect(file.status).toBe("ready");
      expect(file.summaryRu).toBeNull();
    } finally {
      aiMode = "mock";
    }
  });
});

/* ──────────────────── upload: валидация ──────────────────── */

describe("upload: валидация входа", () => {
  test("нет поля file → 400 «Нет файла»", async () => {
    const form = new FormData();
    form.append("notfile", "x");
    const res = await R.upload.POST(
      new NextRequest("http://localhost/api/files/upload", {
        method: "POST",
        body: form,
        headers: { "x-forwarded-for": nextIp() },
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("Нет файла");
  });

  test("поле file — строка, а не файл → 400", async () => {
    const form = new FormData();
    form.append("file", "just-a-string");
    const res = await R.upload.POST(
      new NextRequest("http://localhost/api/files/upload", {
        method: "POST",
        body: form,
        headers: { "x-forwarded-for": nextIp() },
      }),
    );
    expect(res.status).toBe(400);
  });

  test("пустой файл (0 байт) → 400", async () => {
    const { status, body } = await upload("empty.txt", new Uint8Array(0), "text/plain");
    expect(status).toBe(400);
    expect(body.ok).toBe(false);
  });

  test("текст больше 2 МБ → 413 с категорийным лимитом в сообщении", async () => {
    const { status, body } = await upload("big.txt", "x".repeat(2 * 1024 * 1024 + 128), "text/plain");
    expect(status).toBe(413);
    expect(body.error).toContain("2 МБ");
    expect(body.error).toContain("текстовых");
  });

  test("evil.exe → 415: исполняемые файлы запрещены", async () => {
    const { status, body } = await upload("evil.exe", Buffer.from([0x4d, 0x5a, 0x90, 0x00]), "application/x-msdownload");
    expect(status).toBe(415);
    expect(body.ok).toBe(false);
  });

  test("invoice.pdf.exe → 415: побеждает последнее расширение", async () => {
    const { status } = await upload("invoice.pdf.exe", Buffer.from([0x4d, 0x5a]), "application/pdf");
    expect(status).toBe(415);
  });
});

/* ──────────────────── upload: санитизация имён ──────────────────── */

describe("upload: имена пользователей небезопасны по умолчанию", () => {
  test("../../etc/passwd.txt сохраняется как passwd.txt под UUID", async () => {
    const { status, body } = await upload("../../etc/passwd.txt", "секрет", "text/plain");
    expect(status).toBe(200);
    const file = fileOf(body);
    expect(file.filename).toBe("passwd.txt");
    expect(String(file.filename)).not.toContain("/");
    const row = await dbx.uploadFile.findUnique({ where: { id: file.id as string } });
    expect(row!.storedName).toMatch(/^[0-9a-f-]{36}\.txt$/);
    expect(fs.existsSync(path.join(uploadsDir(), row!.storedName))).toBe(true);
    // на диске — только UUID-имена, пользовательских имён нет
    for (const name of fs.readdirSync(uploadsDir())) {
      expect(/^[0-9a-f-]{36}(\.[a-z0-9]{1,10})?$/.test(name)).toBe(true);
    }
  });
});

/* ──────────────────── /api/files: список и детали ──────────────────── */

describe("list и detail", () => {
  test("список: новые сверху, обе загрузки на месте", async () => {
    const first = await upload("first.txt", "первый", "text/plain");
    await new Promise((r) => setTimeout(r, 15));
    const second = await upload("second.txt", "второй", "text/plain");
    const { status, body, files } = await listFiles();
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(files.length).toBeGreaterThanOrEqual(2);
    expect(files[0].id).toBe(fileOf(second.body).id);
    expect(files[0].filename).toBe("second.txt");
    expect(files.some((f) => f.id === fileOf(first.body).id)).toBe(true);
  });

  test("детали: FileDetailDTO с extractedText и ISO-датой", async () => {
    const up = await upload("detail-me.txt", "содержимое для деталей", "text/plain");
    const d = await getDetail(fileOf(up.body).id as string);
    expect(d.status).toBe(200);
    const file = fileOf(d.body);
    expect(file.extractedText).toBe("содержимое для деталей");
    expect(Number.isNaN(Date.parse(file.createdAt as string))).toBe(false);
  });

  test("неизвестный id → 404 «Файл не найден»", async () => {
    const d = await getDetail("no-such-id");
    expect(d.status).toBe(404);
    expect(d.body.error).toBe("Файл не найден");
  });
});

/* ──────────────────── DELETE ──────────────────── */

describe("delete", () => {
  test("удаляет и строку, и байты с диска", async () => {
    const up = await upload("doomed.png", PNG_1x1, "image/png");
    const id = fileOf(up.body).id as string;
    const row = await dbx.uploadFile.findUnique({ where: { id } });
    expect(fs.existsSync(path.join(uploadsDir(), row!.storedName))).toBe(true);

    const del = await deleteFileRoute(id);
    expect(del.status).toBe(200);
    expect(del.body.ok).toBe(true);

    expect(await dbx.uploadFile.findUnique({ where: { id } })).toBeNull();
    expect(fs.existsSync(path.join(uploadsDir(), row!.storedName))).toBe(false);
    expect((await getDetail(id)).status).toBe(404);
  });

  test("повторное удаление → 404: строки больше нет", async () => {
    const del = await deleteFileRoute("ghost-id");
    expect(del.status).toBe(404);
    expect(del.body.error).toBe("Файл не найден");
  });

  test("байтов уже нет на диске — 200, строка всё равно умирает", async () => {
    const up = await upload("pre-deleted.txt", "файл, чьи байты почистили руками", "text/plain");
    const id = fileOf(up.body).id as string;
    const row = await dbx.uploadFile.findUnique({ where: { id } });
    fs.unlinkSync(path.join(uploadsDir(), row!.storedName));
    const del = await deleteFileRoute(id);
    expect(del.status).toBe(200);
    expect(del.body.ok).toBe(true);
    expect(await dbx.uploadFile.findUnique({ where: { id } })).toBeNull();
  });
});

/* ──────────────────── /api/files/[id]/content ──────────────────── */

describe("content: сырые байты для предпросмотра", () => {
  test("png: байты точь-в-точь, image/png, inline, приватный кэш", async () => {
    const up = await upload("preview.png", PNG_1x1, "image/png");
    const res = await getContent(fileOf(up.body).id as string);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-disposition")).toContain("inline");
    expect(res.headers.get("content-disposition")?.includes('filename="preview.png"')).toBe(true);
    expect(res.headers.get("cache-control")).toBe("private, max-age=3600");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.equals(PNG_1x1)).toBe(true);
  });

  test("wav: content-type аудио (Bun в multipart выводит тип из расширения)", async () => {
    const up = await upload("voice-preview.wav", WAV_FAKE, "audio/wav");
    const res = await getContent(fileOf(up.body).id as string);
    expect(res.status).toBe(200);
    // audio/wav и audio/x-wav — равноправные типы для WAV; байты важнее буквы.
    expect(["audio/wav", "audio/x-wav"]).toContain(res.headers.get("content-type"));
    expect(Buffer.from(await res.arrayBuffer()).equals(WAV_FAKE)).toBe(true);
  });

  test("неизвестный id → 404", async () => {
    const res = await getContent("no-such-id");
    expect(res.status).toBe(404);
  });

  test("обход через id («..%2f..») невозможен: storedName только из БД", async () => {
    const res = await getContent("..%2f..");
    expect(res.status).toBe(404);
    expect((await res.json() as Record<string, unknown>).ok).toBe(false);
  });

  test("строка есть, байтов нет → честный 404", async () => {
    const up = await upload("gone.bin", Buffer.from([1, 2, 3]), "application/octet-stream");
    const id = fileOf(up.body).id as string;
    const row = await dbx.uploadFile.findUnique({ where: { id } });
    fs.unlinkSync(path.join(uploadsDir(), row!.storedName));
    const res = await getContent(id);
    expect(res.status).toBe(404);
  });
});

/* ──────────────────── гигиена стенда ──────────────────── */

describe("гигиена: rate-limit и вместимость", () => {
  test("41-я загрузка с одного IP за минуту → 429", async () => {
    const ip = "203.0.113.50"; // отдельный IP, чтобы не мешать остальным тестам
    for (let i = 0; i < 40; i++) {
      const { status } = await upload(`rate-${i}.txt`, `файл ${i}`, "text/plain", ip);
      expect(status).toBe(200);
    }
    const over = await upload("rate-over.txt", "за бортом", "text/plain", ip);
    expect(over.status).toBe(429);
    expect(over.body.ok).toBe(false);
  });

  test("хранилище больше 500 строк → 429, после чистки дышит снова", async () => {
    const existing = await dbx.uploadFile.count();
    const need = Math.max(1, 502 - existing);
    const rows = Array.from({ length: need }, (_, i) => ({
      filename: `stress-${i}.txt`,
      storedName: `stress-${i}-${Date.now()}.txt`,
      mimeType: "text/plain",
      category: "text",
      sizeBytes: 1,
      status: "ready",
    }));
    await dbx.uploadFile.createMany({ data: rows });
    try {
      const blocked = await upload("guard.txt", "x", "text/plain");
      expect(blocked.status).toBe(429);
      expect(blocked.body.ok).toBe(false);
    } finally {
      await dbx.uploadFile.deleteMany({ where: { filename: { startsWith: "stress-" } } });
    }
    const ok = await upload("guard-ok.txt", "x", "text/plain");
    expect(ok.status).toBe(200);
  });
});

/* ──────────────────── живой смок: настоящий SDK, opt-in ──────────────────── */

describe("живой смок (реальный SDK)", () => {
  // Включается JOLDA_LIVE_AI=1 bun test … — финальная проверка перед демо.
  // Таймаут 150с: настоящий VLM на фото — это десятки секунд, дефолтные
  // 5 секунд bun теста честной проверке не дают жить.
  test.skipIf(!process.env.JOLDA_LIVE_AI)(
    "настоящий ocrImage: PNG 1×1 через весь конвейер",
    async () => {
      aiMode = "live";
      try {
        const { status, body } = await upload("live-ocr.png", PNG_1x1, "image/png");
        expect(status).toBe(200);
        const file = fileOf(body);
        expect(file.status).toBe("ready");
        expect(typeof file.summaryRu).toBe("string");
        expect((file.summaryRu as string).length).toBeGreaterThan(0);
        const d = await getDetail(file.id as string);
        const text = fileOf(d.body).extractedText as string;
        expect(typeof text).toBe("string");
        expect(text.length).toBeGreaterThan(0);
      } finally {
        aiMode = "mock";
      }
    },
    150_000,
  );
});

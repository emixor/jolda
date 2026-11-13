/**
 * Детерминированное извлечение текста: без модели, чистым кодом.
 * PDF с текстовым слоем (unpdf), docx/pptx (jszip + XML), xlsx/xls (xlsx),
 * txt/csv/md/json — простое чтение. Модель подключается ТОЛЬКО когда этот
 * слой дал пустоту (скан, легаси-формат, медиа).
 *
 * Правило: этот модуль НИКОГДА не бросает исключений — битый буфер
 * возвращает { text: null, pages: null }, и загрузка не падает.
 */
import JSZip from "jszip";
import * as XLSX from "xlsx";
import type { FileCategory } from "./types";

export interface ExtractResult {
  text: string | null;
  pages: number | null;
}

/** Потолок детерминированного текста: 100k символов хватает любому демо-файлу. */
const TEXT_CAP = 100_000;

function cap(s: string): string {
  return s.length > TEXT_CAP ? s.slice(0, TEXT_CAP) : s;
}

/** Значимый ли текст: пробелы и переводы строк за текст не считаем. */
export function hasText(s: string | null | undefined): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

/**
 * Нужна ли модель после пустого детерминированного слоя:
 * медиа (фото/аудио/видео) — всегда; PDF — скан; word — легаси или битый
 * docx; презентация — битый pptx. Excel/text/csv модели не помощник
 * («other» текста и не обещал).
 */
export function needsAiFallback(category: FileCategory, hadText: boolean): boolean {
  if (hadText) return false;
  switch (category) {
    case "image":
    case "audio":
    case "video":
    case "pdf":
    case "word":
    case "presentation":
      return true;
    default:
      return false;
  }
}

/** UTF-8 с удалением BOM — блокноты Windows любят его подкладывать. */
function decodeText(buffer: Buffer): string {
  return buffer.toString("utf8").replace(/^\uFEFF/, "");
}

/**
 * CSV/TSV → выровненная текстовая таблица. Каждая колонка добивается
 * пробелами до самой широкой ячейки, ячейки склеены « | » — агент и человек
 * читают одинаково. Берём первые 200 строк: хвост на 10k строк резюме не меняет.
 */
function renderTable(raw: string, delim: string, maxLines = 200): string | null {
  const lines = raw.split(/\r?\n/).slice(0, maxLines);
  const rows = lines
    .map((line) => (line.length === 0 ? [] : line.split(delim).map((c) => c.trim())))
    .filter((cells) => cells.some((c) => c !== ""));
  if (rows.length === 0) return null;
  // Кавычки внутри CSV не разбираем — демо-прайсы из WhatsApp простые,
  // а усложнение парсера не переживает встречи с реальностью.
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, i) => {
      widths[i] = Math.max(widths[i] ?? 0, cell.length);
    });
  }
  return cap(rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join(" | ")).join("\n"));
}

/** Excel (xlsx/xlsm/ods и бинарный .xls — пакет xlsx читает и BIFF). */
function extractExcel(buffer: Buffer): ExtractResult {
  // Проверка магических байтов: xlsx-пакет xlsx на мусоре НЕ бросает
  // исключение, а выдумывает лист с абракадаброй. Честный null лучше
  // «прайса» из кракозябр: ZIP-магия (xlsx/xlsm/ods) или OLE2 (.xls).
  if (buffer.length < 8) return { text: null, pages: null };
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isOle2 =
    buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
  if (!isZip && !isOle2) return { text: null, pages: null };

  const wb = XLSX.read(buffer, { type: "buffer" });
  const chunks: string[] = [];
  let dataRows = 0;
  for (const name of wb.SheetNames) {
    const sheet = wb.Sheets[name];
    if (!sheet) continue;
    const sheetLines: string[] = [`=== Лист: ${name} ===`];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: "",
    });
    for (const row of rows) {
      const cells = row.map((cell) => String(cell ?? "").trim());
      if (cells.every((cell) => cell === "")) continue; // пустые строки пропускаем
      sheetLines.push(cells.join(" | "));
      dataRows += 1;
    }
    if (sheetLines.length > 1) chunks.push(...sheetLines);
  }
  // Листы без единой строки данных — это не таблица, а пустышка/мусор.
  if (dataRows === 0) return { text: null, pages: null };
  return {
    text: cap(chunks.join("\n")),
    pages: wb.SheetNames.length, // «страницы» excel — это листы
  };
}

/** XML-сущности в прогонах <w:t>/<a:t>: &amp; и компания. */
function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&"); // amp — последним, иначе двойное раскрытие
}

/** Word .docx: текст из прогонов <w:t>, абзацы </w:p> → переводы строк. */
async function extractDocx(buffer: Buffer): Promise<ExtractResult> {
  const zip = await JSZip.loadAsync(buffer);
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) return { text: null, pages: null };
  const lines: string[] = [];
  for (const paragraph of xml.split(/<\/w:p>/)) {
    const normalized = paragraph.replace(/<w:tab[^>]*\/>/g, " ");
    const runs = [...normalized.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) =>
      decodeXmlEntities(m[1]),
    );
    const line = runs.join("").trim();
    if (line) lines.push(line);
  }
  const text = lines.join("\n");
  return { text: hasText(text) ? cap(text) : null, pages: null };
}

/** Презентация .pptx: слайды ppt/slides/slideN.xml, текст из <a:t>. */
async function extractPptx(buffer: Buffer): Promise<ExtractResult> {
  const zip = await JSZip.loadAsync(buffer);
  const slides = Object.keys(zip.files)
    .map((name) => name.match(/^ppt\/slides\/slide(\d+)\.xml$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  if (slides.length === 0) return { text: null, pages: null };
  const chunks: string[] = [];
  for (const match of slides) {
    const xml = await zip.file(match[0])?.async("string");
    if (!xml) continue;
    const runs = [...xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)].map((m) =>
      decodeXmlEntities(m[1]),
    );
    chunks.push(`--- Слайд ${match[1]} ---`);
    const slideText = runs.join(" ").trim();
    if (slideText) chunks.push(slideText);
  }
  const text = chunks.join("\n");
  return {
    text: hasText(text) ? cap(text) : null,
    pages: slides.length, // «страницы» презентации — это слайды
  };
}

/**
 * PDF через unpdf (сборка pdf.js под серверлесс). Скан без текстового слоя
 * даёт меньше 30 непробельных символов — тогда текст обнуляем, и вызывающий
 * маршрут отдаст файл модели через file_url (она читает глазами).
 */
async function extractPdf(buffer: Buffer): Promise<ExtractResult> {
  // Ленивый импорт: unpdf тянется только когда реально пришёл PDF.
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const { text, totalPages } = await extractText(pdf, { mergePages: true });
  // mergePages:true обещает строку, но на случай чужой версии — страховка.
  const rawText: unknown = text;
  const merged =
    typeof rawText === "string"
      ? rawText
      : Array.isArray(rawText)
        ? (rawText as string[]).join("\n")
        : "";
  const pages = typeof totalPages === "number" ? totalPages : null;
  if (merged.replace(/\s/g, "").length < 30) {
    return { text: null, pages }; // скан: слоя нет, но страницы посчитали
  }
  return { text: cap(merged.trim()), pages };
}

/**
 * Точка входа: категория решает, какой парсер запускать. Расширение
 * докручивает выбор внутри категории (docx против легаси .doc).
 */
export async function extractTextFromFile(
  buffer: Buffer,
  category: FileCategory,
  _mimeType: string,
  filename: string,
): Promise<ExtractResult> {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  try {
    switch (category) {
      case "text":
        return { text: cap(decodeText(buffer)), pages: null };
      case "csv":
        return {
          text: renderTable(decodeText(buffer), ext === "tsv" ? "\t" : ","),
          pages: null,
        };
      case "excel":
        return extractExcel(buffer);
      case "word": {
        if (ext === "docx") return await extractDocx(buffer);
        // .doc/.rtf/.odt — легаси без читаемого XML: честный null, модель разберётся
        return { text: null, pages: null };
      }
      case "presentation":
        return await extractPptx(buffer);
      case "pdf":
        return await extractPdf(buffer);
      default:
        // image/audio/video — работа модели; other — текста не обещали
        return { text: null, pages: null };
    }
  } catch {
    // Битый буфер — не повод ронять загрузку: файл уже на диске, статус решит маршрут.
    return { text: null, pages: null };
  }
}

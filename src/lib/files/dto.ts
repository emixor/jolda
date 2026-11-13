/**
 * Мапперы строк БД → публичные DTO и санитизация MIME-типа.
 * Отдельный модуль, чтобы и /api/files/*, и тесты считали «лицо файла»
 * одинаково — без расхождений между списком и деталями.
 */
import type { UploadFile } from "@prisma/client";
import type { FileCategory, FileDTO, FileDetailDTO, FileStatus } from "./types";

/** Строка UploadFile → публичный FileDTO (без extractedText — он тяжёлый). */
export function toDTO(row: UploadFile): FileDTO {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    category: row.category as FileCategory,
    sizeBytes: row.sizeBytes,
    status: row.status as FileStatus,
    summaryRu: row.summaryRu,
    pages: row.pages,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Строка UploadFile → FileDetailDTO с полным извлечённым текстом. */
export function toDetailDTO(row: UploadFile): FileDetailDTO {
  return { ...toDTO(row), extractedText: row.extractedText };
}

/**
 * MIME по расширению, когда клиент прислал пустой тип или универсальный
 * application/octet-stream (так делает curl). Нужно для честного inline-просмотра:
 * без Content-Type браузер не покажет ни фото, ни аудио.
 */
const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  heic: "image/heic",
  svg: "image/svg+xml",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  flac: "audio/flac",
  opus: "audio/ogg",
  mp4: "video/mp4",
  mov: "video/quicktime",
  avi: "video/x-msvideo",
  webm: "video/webm",
  mkv: "video/x-matroska",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  rtf: "application/rtf",
  odt: "application/vnd.oasis.opendocument.text",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odp: "application/vnd.oasis.opendocument.presentation",
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  log: "text/plain",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  zip: "application/zip",
};

/** Приоритет: честный тип клиента → тип по расширению → octet-stream. */
export function guessMime(filename: string, provided: string): string {
  const base = (provided || "").split(";")[0].trim().toLowerCase();
  if (base && base !== "application/octet-stream") return base;
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  return MIME_BY_EXT[ext] ?? (base || "application/octet-stream");
}

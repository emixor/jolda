/**
 * Контракт файлового конвейера: типы, категории, лимиты.
 * Единый источник правды для API (/api/files/*), UI и тестов.
 * Сервер и клиент импортируют отсюда — никаких расхождений.
 */

export type FileCategory =
  | "image"
  | "audio"
  | "video"
  | "pdf"
  | "word"
  | "excel"
  | "presentation"
  | "text"
  | "csv"
  | "other";

export type FileStatus = "stored" | "extracting" | "ready" | "failed";

/** Публичное лицо файла — то, что уходит в UI и агенту. */
export interface FileDTO {
  id: string;
  filename: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  status: FileStatus;
  /** Краткое русское резюме (1–3 предложения) — карточка в чате и списке. */
  summaryRu: string | null;
  /** Страницы / слайды / листы, если удалось посчитать. */
  pages: number | null;
  error: string | null;
  createdAt: string; // ISO
}

/** FileDTO + полный извлечённый текст — только по запросу /api/files/:id. */
export interface FileDetailDTO extends FileDTO {
  extractedText: string | null;
}

/** Расширение → категория. Приоритет: расширение, потом MIME. */
export const EXTENSION_MAP: Record<string, FileCategory> = {
  jpg: "image",
  jpeg: "image",
  png: "image",
  webp: "image",
  gif: "image",
  bmp: "image",
  heic: "image",
  svg: "image",
  mp3: "audio",
  wav: "audio",
  m4a: "audio",
  aac: "audio",
  ogg: "audio",
  flac: "audio",
  opus: "audio",
  mp4: "video",
  mov: "video",
  avi: "video",
  webm: "video",
  mkv: "video",
  pdf: "pdf",
  doc: "word",
  docx: "word",
  rtf: "word",
  odt: "word",
  xls: "excel",
  xlsx: "excel",
  xlsm: "excel",
  ods: "excel",
  ppt: "presentation",
  pptx: "presentation",
  odp: "presentation",
  txt: "text",
  md: "text",
  json: "text",
  log: "text",
  csv: "csv",
  tsv: "csv",
};

/** Лимиты по категориям: байты. Демо-масштаб: счёт — не фильм. */
export const SIZE_LIMITS: Record<FileCategory, number> = {
  image: 12 * 1024 * 1024,
  audio: 25 * 1024 * 1024,
  video: 60 * 1024 * 1024,
  pdf: 25 * 1024 * 1024,
  word: 25 * 1024 * 1024,
  excel: 25 * 1024 * 1024,
  presentation: 25 * 1024 * 1024,
  text: 2 * 1024 * 1024,
  csv: 10 * 1024 * 1024,
  other: 5 * 1024 * 1024,
};

export const MAX_FILES_PER_SESSION = 60;

/** Категория по имени файла (расширение), с фолбэком на MIME.
 *  Особый случай: webm — контейнер и для видео, и для голосовых записей
 *  MediaRecorder. MIME «audio/webm…» решает спор в пользу аудио:
 *  голосовое должно попасть в ASR, а не в видео-конвейер. */
export function categoryFor(filename: string, mimeType: string): FileCategory {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (ext === "webm" && mimeType.toLowerCase().startsWith("audio/")) return "audio";
  const byExt = EXTENSION_MAP[ext];
  if (byExt) return byExt;
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("audio/")) return "audio";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType.includes("word") || mimeType.includes("officedocument.wordprocessing")) return "word";
  if (mimeType.includes("spreadsheet") || mimeType.includes("excel") || mimeType.includes("csv")) return "excel";
  if (mimeType.includes("presentation") || mimeType.includes("powerpoint")) return "presentation";
  if (mimeType.startsWith("text/")) return "text";
  return "other";
}

/** Человекочитаемый размер для UI. */
export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

/**
 * Исполняемые и скриптовые файлы не принимаем ВООБЩЕ: импортёру из WhatsApp
 * они не нужны, а демо-стенду — лишняя поверхность атаки. Расширение
 * считается по последней точке, поэтому «invoice.pdf.exe» — это exe.
 */
export const DENIED_EXTENSIONS: readonly string[] = [
  "exe",
  "msi",
  "bat",
  "cmd",
  "com",
  "scr",
  "ps1",
  "vbs",
  "jar",
  "dll",
  "sh",
  "app",
];

/** Правда ли, что расширение файла в стоп-листе. */
export function isDeniedFilename(filename: string): boolean {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  return DENIED_EXTENSIONS.includes(ext);
}

/** Ответ загрузки: единая форма ok/file. */
export interface UploadResponse {
  ok: boolean;
  file?: FileDTO;
  error?: string;
}

/**
 * Слова файлового слоя — три языка, полный набор для каждого:
 * загрузка, статусы, категории, превью. Отдельный модуль (не в index.ts),
 * чтобы файловый UI развивался независимо от основного словаря.
 */
export type FilesLocale = "ru" | "kz" | "en";

export interface FilesCopy {
  upload: string;
  uploading: string;
  readingFile: string;
  dropHint: string;
  dropHintCompact: string;
  attach: string;
  attachHint: string;
  remove: string;
  delete: string;
  preview: string;
  download: string;
  openFile: string;
  statusReady: string;
  statusStored: string;
  statusExtracting: string;
  statusFailed: string;
  pages: string;
  categoryImage: string;
  categoryAudio: string;
  categoryVideo: string;
  categoryPdf: string;
  categoryWord: string;
  categoryExcel: string;
  categoryPresentation: string;
  categoryText: string;
  categoryCsv: string;
  categoryOther: string;
  errTooLarge: string;
  errNetwork: string;
  errUnsupported: string;
  extractedTitle: string;
  noSummary: string;
  failedNote: string;
  voiceRecording: string;
  voiceStop: string;
  voiceMic: string;
  voiceShort: string;
}

const ru: FilesCopy = {
  upload: "Загрузить файл",
  uploading: "Загружаю…",
  readingFile: "Читаю файл…",
  dropHint: "Перетащите файл сюда или нажмите — счёт, фото, голосовое, видео, Excel, PDF",
  dropHintCompact: "Файл: счёт, фото, голос, Excel, PDF",
  attach: "Прикрепить файл",
  attachHint: "Счёт, фото упаковки, голосовое поставщика — Жол прочитает",
  remove: "Убрать",
  delete: "Удалить",
  preview: "Предпросмотр",
  download: "Скачать",
  openFile: "Открыть",
  statusReady: "прочитан",
  statusStored: "сохранён",
  statusExtracting: "читаю…",
  statusFailed: "не прочитался",
  pages: "стр.",
  categoryImage: "Фото",
  categoryAudio: "Аудио",
  categoryVideo: "Видео",
  categoryPdf: "PDF",
  categoryWord: "Word",
  categoryExcel: "Excel",
  categoryPresentation: "Презентация",
  categoryText: "Текст",
  categoryCsv: "Таблица",
  categoryOther: "Файл",
  errTooLarge: "Файл больше лимита",
  errNetwork: "Сеть не отвечает — файл не загружен",
  errUnsupported: "Такой файл не принимаем",
  extractedTitle: "Извлечённый текст",
  noSummary: "Резюме появится после обработки",
  failedNote: "Файл сохранён, но текст не извлечён — модель недоступна",
  voiceRecording: "Идёт запись…",
  voiceStop: "Остановить и отправить",
  voiceMic: "Голосовое сообщение",
  voiceShort: "Слишком короткая запись",
};

const kz: FilesCopy = {
  upload: "Файл жүктеу",
  uploading: "Жүктеп жатырмын…",
  readingFile: "Файлды оқып жатырмын…",
  dropHint: "Файлды осында тартып әкеліңіз немесе басыңыз — есеп-шот, фото, дауыс, видео, Excel, PDF",
  dropHintCompact: "Файл: есеп-шот, фото, дауыс, Excel, PDF",
  attach: "Файл тіркеу",
  attachHint: "Есеп-шот, буу фотосы, жеткізушінің дауысы — Жол оқиды",
  remove: "Алу",
  delete: "Жою",
  preview: "Алдын ала қарау",
  download: "Жүктеп алу",
  openFile: "Ашу",
  statusReady: "оқылды",
  statusStored: "сақталды",
  statusExtracting: "оқып жатырмын…",
  statusFailed: "оқылмады",
  pages: "бет",
  categoryImage: "Фото",
  categoryAudio: "Дыбыс",
  categoryVideo: "Бейне",
  categoryPdf: "PDF",
  categoryWord: "Word",
  categoryExcel: "Excel",
  categoryPresentation: "Презентация",
  categoryText: "Мәтін",
  categoryCsv: "Кесте",
  categoryOther: "Файл",
  errTooLarge: "Файл шектен асқан",
  errNetwork: "Желі жауап бермейді — файл жүктелмеді",
  errUnsupported: "Мұндай файлды қабылдамаймыз",
  extractedTitle: "Алынған мәтін",
  noSummary: "Резюме өңдеуден кейін пайда болады",
  failedNote: "Файл сақталды, бірақ мәтін алынбады — модель қолжетімсіз",
  voiceRecording: "Жазба жүріп жатыр…",
  voiceStop: "Тоқтатып жіберу",
  voiceMic: "Дауыстық хабар",
  voiceShort: "Жазба тым қысқа",
};

const en: FilesCopy = {
  upload: "Upload file",
  uploading: "Uploading…",
  readingFile: "Reading file…",
  dropHint: "Drop a file here or click — invoice, photo, voice note, video, Excel, PDF",
  dropHintCompact: "File: invoice, photo, voice, Excel, PDF",
  attach: "Attach file",
  attachHint: "Invoice, packing photo, supplier voice note — Zhol will read it",
  remove: "Remove",
  delete: "Delete",
  preview: "Preview",
  download: "Download",
  openFile: "Open",
  statusReady: "read",
  statusStored: "stored",
  statusExtracting: "reading…",
  statusFailed: "not read",
  pages: "pages",
  categoryImage: "Photo",
  categoryAudio: "Audio",
  categoryVideo: "Video",
  categoryPdf: "PDF",
  categoryWord: "Word",
  categoryExcel: "Excel",
  categoryPresentation: "Slides",
  categoryText: "Text",
  categoryCsv: "Table",
  categoryOther: "File",
  errTooLarge: "File exceeds the limit",
  errNetwork: "Network is silent — file not uploaded",
  errUnsupported: "This file type is not accepted",
  extractedTitle: "Extracted text",
  noSummary: "Summary appears after processing",
  failedNote: "File stored, but text not extracted — model unavailable",
  voiceRecording: "Recording…",
  voiceStop: "Stop and send",
  voiceMic: "Voice message",
  voiceShort: "Recording too short",
};

const MAP: Record<FilesLocale, FilesCopy> = { ru, kz, en };

export function getFilesCopy(locale: FilesLocale): FilesCopy {
  return MAP[locale] ?? ru;
}

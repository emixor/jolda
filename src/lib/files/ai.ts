/**
 * ИИ-слой файлового конвейера: фото (OCR), видео (погрузка), документы
 * (скан-PDF и легаси-форматы), аудио (ASR) и русские резюме.
 *
 * Правило дома: ЛЮБАЯ ошибка — тихий null. Демо живёт без сети и без ключей:
 * жюри никогда не должно видеть «API key missing». Таймауты настоящие —
 * Promise.race по образцу src/ai/server.ts, таймер снимается в finally.
 */
import ZAI from "z-ai-web-dev-sdk";
import { chat } from "@/ai/server";

/** Гонка работы с таймаутом: кто первый. Ошибка работы = null, не исключение. */
async function raceTimeout<T>(work: () => Promise<T>, timeoutMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  // Отдельный then-обработчик: если работа падает ПОСЛЕ победы таймаута,
  // процесс не должен поймать unhandled rejection.
  const request = work().then(
    (value) => value,
    () => null,
  );
  try {
    return await Promise.race([request, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Части мультимодального сообщения (image_url | video_url | file_url). */
type VisionPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "video_url"; video_url: { url: string } }
  | { type: "file_url"; file_url: { url: string } };

/** Единый вызов vision-модели: данные приходят data-URL с base64. */
async function vision(parts: VisionPart[], timeoutMs: number): Promise<string | null> {
  return raceTimeout(async () => {
    const zai = await ZAI.create();
    const completion = await zai.chat.completions.createVision({
      model: "glm-4.6v", // референсный скрипт skills/VLM/scripts/vlm.ts
      messages: [{ role: "user", content: parts }],
      thinking: { type: "disabled" },
    });
    const text = completion.choices?.[0]?.message?.content;
    if (typeof text !== "string" || text.trim().length === 0) return null;
    return text.trim();
  }, timeoutMs);
}

/**
 * OCR фото: счёт, накладная, этикетка. Структурированный вывод — суммы,
 * даты, артикулы, веса; фото без текста превращается в описание («на фото
 * коробка с надписью…» — агенту всё равно есть чем работать).
 */
export async function ocrImage(
  buffer: Buffer,
  mimeType: string,
  _filename: string,
): Promise<string | null> {
  const mime = mimeType.startsWith("image/") ? mimeType : "image/png";
  return vision(
    [
      {
        type: "text",
        text: "Извлеки весь текст с изображения (счёт, накладная, фото этикетки). Верни структурированный текст: заголовок, все суммы, даты, артикулы, веса. Если текста нет — опиши, что на фото.",
      },
      { type: "image_url", image_url: { url: `data:${mime};base64,${buffer.toString("base64")}` } },
    ],
    45_000,
  );
}

/**
 * Видео погрузки: состояние коробок, повреждения, число мест — глазами модели.
 * Видео разбирается дольше фото, таймаут соответствующий.
 */
export async function describeVideo(
  buffer: Buffer,
  mimeType: string,
  _filename: string,
): Promise<string | null> {
  const mime = mimeType.startsWith("video/") ? mimeType : "video/mp4";
  return vision(
    [
      {
        type: "text",
        text: "Это видео погрузки товара от поставщика. Опиши по-русски: как идёт погрузка, состояние коробок и упаковки, есть ли видимые повреждения, сколько примерно мест/паллет. Если читаются надписи или номера на коробках — выпиши их.",
      },
      { type: "video_url", video_url: { url: `data:${mime};base64,${buffer.toString("base64")}` } },
    ],
    90_000,
  );
}

/**
 * Документ без текстового слоя: скан-PDF и легаси .doc/.rtf/.odt.
 * Модель читает файл целиком через file_url.
 */
export async function extractDocument(
  buffer: Buffer,
  mimeType: string,
  _filename: string,
): Promise<string | null> {
  const mime = mimeType && mimeType !== "application/octet-stream" ? mimeType : "application/pdf";
  return vision(
    [
      {
        type: "text",
        text: "Извлеки весь текст документа (счёт, контракт, спецификация, прайс-лист). Верни структурированный текст: реквизиты сторон, все суммы и валюты, даты, позиции и количество. Если текст не извлекается — опиши, что видно в документе.",
      },
      { type: "file_url", file_url: { url: `data:${mime};base64,${buffer.toString("base64")}` } },
    ],
    60_000,
  );
}

/** Голосовое сообщение поставщика → текст (ASR). */
export async function transcribeAudio(
  buffer: Buffer,
  _filename: string,
): Promise<string | null> {
  return raceTimeout(async () => {
    const zai = await ZAI.create();
    const asr = await zai.audio.asr.create({ file_base64: buffer.toString("base64") });
    const text = asr?.text;
    if (typeof text !== "string" || text.trim().length === 0) return null;
    return text.trim();
  }, 60_000);
}

/**
 * Краткое русское резюме извлечённого текста — карточка файла в чате и списке.
 * Вход урезан до 6000 символов: резюме не обязано читать прайс на 9000 строк,
 * чтобы сказать «это прайс на худи, цены в юанях».
 */
export async function summarizeRu(
  text: string,
  filename: string,
  category: string,
): Promise<string | null> {
  const clipped = text.slice(0, 6_000);
  if (clipped.trim().length === 0) return null;
  const safeName = filename.slice(0, 80);
  return chat(
    [
      {
        role: "system",
        content:
          "Ты — ассистент JOLDA, сервиса импорт-аналитики для малого бизнеса Казахстана. Отвечай только по-русски, коротко и по делу.",
      },
      {
        role: "user",
        content: `Файл «${safeName}» (категория: ${category}). Содержимое:\n\n${clipped}\n\nСделай краткое резюме файла для казахстанского импортёра (1–3 предложения, по-русски): что это за документ, ключевые суммы/цифры, на что смотреть.`,
      },
    ],
    { timeoutMs: 25_000 },
  );
}

/**
 * Дисковый слой файлового конвейера: сохранение, чтение, удаление.
 *
 * Философия: байты пользователей живут в db/uploads/ (каталог можно подменить
 * через JOLDA_UPLOADS_DIR — тесты указывают на времянку), имена на диске —
 * всегда наш UUID, а не то, что прислал браузер. Пользовательское имя
 * остаётся только в БД для показа — «жюри не должно видеть ошибок»,
 * а/tmp/../etc/passwd в каталоге загрузок — это ошибка по определению.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/** Каталог загрузок. Тесты подменяют через JOLDA_UPLOADS_DIR. */
export function uploadsDir(): string {
  return path.resolve(process.cwd(), process.env.JOLDA_UPLOADS_DIR ?? "db/uploads");
}

async function ensureDir(): Promise<string> {
  const dir = uploadsDir();
  // mkdir recursive: «свежий клон» поднимается без ручной подготовки каталога.
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Кириллица → латиница. Белый список [a-z0-9_.-] обязан пройти, но имена
 * вида «Счёт №42.pdf» не должны превращаться в «_____.pdf» — импортёр
 * узнаёт свои файлы по имени.
 */
const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
  и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh",
  щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

/** Расширение с точкой (строчными) или пустая строка. */
export function extensionOf(name: string): string {
  const m = name.match(/\.([a-z0-9]{1,10})$/);
  return m ? `.${m[1]}` : "";
}

/**
 * Пользовательское имя → безопасное имя. Срезаем пути (Unix и Windows),
 * транслитерируем, прогоняем через белый список, ужимаем до 120 символов,
 * сохраняя расширение. Результат годится и для БД, и для показа.
 */
export function sanitizeOriginalName(originalName: string): string {
  // 1) только последний сегмент пути — «../../etc/passwd.txt» → «passwd.txt»
  let name = (originalName.split(/[\\/]/).pop() ?? "").trim();
  // 2) нижний регистр + транслит: «Счёт 42.pdf» → «schet 42.pdf»
  name = name
    .toLowerCase()
    .replace(/[а-яё]/g, (ch) => TRANSLIT[ch] ?? "");
  // 3) белый список: всё постороннее схлопывается в один подчёркивающий разделитель
  name = name
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/_{2,}/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "");
  if (name.length === 0) return "file";
  // 4) лимит длины — расширение сохраняем, чтобы категория не «отвалилась»
  const ext = extensionOf(name);
  if (name.length > 120) {
    const stem = name.slice(0, name.length - ext.length);
    name = stem.slice(0, Math.max(1, 120 - ext.length)).replace(/[_.-]+$/g, "") + ext;
  }
  return name;
}

/**
 * Путь строго ВНУТРИ каталога загрузок — иначе исключение. Тройная защита:
 * белый список символов имени, явный запрет «..»/разделителей и финальная
 * проверка resolve() на принадлежность каталогу. storedName приходит из БД,
 * но параноик живёт дольше.
 */
function resolveInside(storedName: string): string {
  const dir = uploadsDir();
  if (
    !storedName ||
    storedName.includes("/") ||
    storedName.includes("\\") ||
    storedName.includes("..") ||
    !/^[A-Za-z0-9._-]+$/.test(storedName)
  ) {
    throw new Error(`Недопустимое имя файла на диске: ${JSON.stringify(storedName)}`);
  }
  const full = path.resolve(dir, storedName);
  if (full === dir || !full.startsWith(dir + path.sep)) {
    throw new Error(`Путь вне каталога загрузок: ${JSON.stringify(storedName)}`);
  }
  return full;
}

export interface StoredFile {
  /** Имя на диске: UUID + расширение. Никогда не пользовательское. */
  storedName: string;
  /** Санитизированное пользовательское имя — для БД и показа. */
  filename: string;
}

/** Сохранить байты; пользовательское имя очищается, на диске — UUID. */
export async function saveFile(buffer: Buffer, originalName: string): Promise<StoredFile> {
  const dir = await ensureDir();
  const filename = sanitizeOriginalName(originalName);
  const storedName = crypto.randomUUID() + extensionOf(filename);
  await fs.writeFile(path.join(dir, storedName), buffer);
  return { storedName, filename };
}

/** Прочитать байты. Бросает исключение и на «нет файла», и на попытку выхода из каталога. */
export async function readFile(storedName: string): Promise<Buffer> {
  return fs.readFile(resolveInside(storedName));
}

/**
 * Удалить файл. Отсутствующий файл — не ошибка (DELETE в API обязан быть
 * идемпотентным), но попытка обхода каталога — исключение.
 */
export async function deleteFile(storedName: string): Promise<void> {
  try {
    await fs.unlink(resolveInside(storedName));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code !== "ENOENT") throw e;
  }
}

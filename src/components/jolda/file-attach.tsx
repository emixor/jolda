"use client";
/**
 * Файловый слой UI — один источник для чата Жол, Вскрытия и библиотеки
 * документов. Файл везде файл: та же карточка, тот же статус, те же иконки.
 *
 * Загрузка синхронная: сервер возвращает файл УЖЕ с извлечённым текстом
 * и резюме («Читаю файл…» — честная подпись, пока POST идёт).
 */
import * as React from "react";
import type { FileDTO, FileCategory } from "@/lib/files/types";
import { humanSize } from "@/lib/files/types";
import { getFilesCopy, type FilesCopy, type FilesLocale } from "@/copy/files";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  Image as ImageIcon,
  FileAudio,
  FileVideo,
  FileText,
  FileSpreadsheet,
  Presentation,
  File as FileFallbackIcon,
  Loader2,
  Paperclip,
  UploadCloud,
  X,
  CheckCircle2,
  TriangleAlert,
} from "lucide-react";

/* ---------- Хук загрузки: одна дверь к /api/files/upload ---------- */

export interface UploadState {
  uploading: boolean;
  uploadFile: (file: File, locale?: FilesLocale) => Promise<FileDTO | null>;
}

export function useUpload(): UploadState {
  const [uploading, setUploading] = React.useState(false);

  const uploadFile = React.useCallback(
    async (file: File, locale: FilesLocale = "ru"): Promise<FileDTO | null> => {
      setUploading(true);
      try {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch("/api/files/upload", { method: "POST", body: form });
        const data = (await res.json()) as { ok: boolean; file?: FileDTO; error?: string };
        if (!res.ok || !data.ok || !data.file) {
          toast.error(data.error ?? getFilesCopy(locale).errNetwork);
          return null;
        }
        return data.file;
      } catch {
        toast.error(getFilesCopy(locale).errNetwork);
        return null;
      } finally {
        setUploading(false);
      }
    },
    [],
  );

  return { uploading, uploadFile };
}

/* ---------- Иконки и статусы ---------- */

const CATEGORY_ICONS: Record<FileCategory, React.ComponentType<{ className?: string }>> = {
  image: ImageIcon,
  audio: FileAudio,
  video: FileVideo,
  pdf: FileText,
  word: FileText,
  excel: FileSpreadsheet,
  presentation: Presentation,
  text: FileText,
  csv: FileSpreadsheet,
  other: FileFallbackIcon,
};

export function FileIcon({ category, className }: { category: FileCategory; className?: string }) {
  const Icon = CATEGORY_ICONS[category] ?? FileFallbackIcon;
  return <Icon className={cn("size-4", className)} aria-hidden />;
}

export function categoryLabel(c: FilesCopy, category: FileCategory): string {
  const map: Record<FileCategory, string> = {
    image: c.categoryImage,
    audio: c.categoryAudio,
    video: c.categoryVideo,
    pdf: c.categoryPdf,
    word: c.categoryWord,
    excel: c.categoryExcel,
    presentation: c.categoryPresentation,
    text: c.categoryText,
    csv: c.categoryCsv,
    other: c.categoryOther,
  };
  return map[category] ?? c.categoryOther;
}

export function FileStatusDot({ status }: { status: FileDTO["status"] }) {
  if (status === "extracting" || status === "stored") {
    return <Loader2 className="size-3.5 animate-spin text-ink-soft" aria-hidden />;
  }
  if (status === "failed") {
    return <TriangleAlert className="size-3.5 text-risk" aria-hidden />;
  }
  return <CheckCircle2 className="size-3.5 text-good" aria-hidden />;
}

export function fileStatusLabel(c: FilesCopy, status: FileDTO["status"]): string {
  switch (status) {
    case "ready":
      return c.statusReady;
    case "stored":
      return c.statusStored;
    case "extracting":
      return c.statusExtracting;
    case "failed":
      return c.statusFailed;
  }
}

/* ---------- Чип файла: иконка, имя, размер, статус ---------- */

export function FileChip({
  file,
  onRemove,
  locale = "ru",
  compact = false,
}: {
  file: FileDTO;
  onRemove?: () => void;
  locale?: FilesLocale;
  compact?: boolean;
}) {
  const c = getFilesCopy(locale);
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-card px-2.5 py-1 text-xs",
        file.status === "failed" && "border-risk/40",
      )}
      title={`${file.filename} · ${humanSize(file.sizeBytes)}`}
    >
      <FileIcon category={file.category} />
      <span className="truncate max-w-40 font-medium">{file.filename}</span>
      {!compact && <span className="text-ink-soft shrink-0">{humanSize(file.sizeBytes)}</span>}
      <FileStatusDot status={file.status} />
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={c.remove}
          className="shrink-0 rounded-full p-0.5 hover:bg-accent"
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  );
}

/* ---------- Кнопка «прикрепить» ---------- */

export function AttachButton({
  onFile,
  disabled,
  locale = "ru",
  className,
}: {
  onFile: (f: File) => void;
  disabled?: boolean;
  locale?: FilesLocale;
  className?: string;
}) {
  const c = getFilesCopy(locale);
  const ref = React.useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => ref.current?.click()}
        disabled={disabled}
        aria-label={c.attach}
        title={c.attachHint}
        className={cn(
          "inline-flex size-10 shrink-0 items-center justify-center rounded-jolda border border-line bg-card text-ink hover:bg-accent disabled:opacity-50 transition-colors",
          className,
        )}
      >
        <Paperclip className="size-4" />
      </button>
    </>
  );
}

/* ---------- Зона перетаскивания ---------- */

export function FileDropZone({
  onFile,
  locale = "ru",
  compact = false,
  disabled = false,
  busy = false,
  className,
}: {
  onFile: (f: File) => void;
  locale?: FilesLocale;
  compact?: boolean;
  disabled?: boolean;
  busy?: boolean;
  className?: string;
}) {
  const c = getFilesCopy(locale);
  const [over, setOver] = React.useState(false);
  const ref = React.useRef<HTMLInputElement>(null);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (disabled) return;
        const f = e.dataTransfer.files?.[0];
        if (f) onFile(f);
      }}
      className={cn(
        "rounded-jolda border border-dashed border-line bg-card/50 px-4 py-3 text-center transition-colors",
        over && "border-ink bg-accent",
        disabled && "opacity-50 pointer-events-none",
        className,
      )}
    >
      <input
        ref={ref}
        type="file"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => ref.current?.click()}
        className="inline-flex items-center gap-2 text-[13px] text-ink hover:text-ink/80"
        disabled={disabled}
      >
        {busy ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <UploadCloud className="size-4" aria-hidden />
        )}
        {busy ? c.readingFile : compact ? c.dropHintCompact : c.dropHint}
      </button>
    </div>
  );
}

/* ---------- Превью: картинка, плеер или карточка документа ---------- */

export function FilePreview({
  file,
  locale = "ru",
  className,
}: {
  file: FileDTO;
  locale?: FilesLocale;
  className?: string;
}) {
  const c = getFilesCopy(locale);
  const src = `/api/files/${file.id}/content`;

  if (file.category === "image") {
    return (
      <figure className={cn("space-y-1", className)}>
        <img
          src={src}
          alt={file.filename}
          className="max-h-64 w-full rounded-jolda border border-line object-contain bg-background"
        />
        <figcaption className="text-[11px] text-ink-soft">
          {file.filename} · {humanSize(file.sizeBytes)}
        </figcaption>
      </figure>
    );
  }
  if (file.category === "audio") {
    return (
      <div className={cn("space-y-1", className)}>
        <audio controls src={src} className="w-full" preload="metadata">
          <track kind="captions" />
        </audio>
        <p className="text-[11px] text-ink-soft">
          {file.filename} · {humanSize(file.sizeBytes)}
        </p>
      </div>
    );
  }
  if (file.category === "video") {
    return (
      <figure className={cn("space-y-1", className)}>
        <video controls src={src} className="max-h-72 w-full rounded-jolda border border-line bg-black/5" preload="metadata">
          <track kind="captions" />
        </video>
        <figcaption className="text-[11px] text-ink-soft">
          {file.filename} · {humanSize(file.sizeBytes)}
        </figcaption>
      </figure>
    );
  }
  return (
    <div className={cn("rounded-jolda border border-line bg-card p-3 space-y-2", className)}>
      <div className="flex items-center gap-2">
        <FileIcon category={file.category} className="size-5" />
        <span className="truncate text-[13px] font-semibold">{file.filename}</span>
        {file.pages != null && (
          <span className="text-[11px] text-ink-soft">
            {file.pages} {c.pages}
          </span>
        )}
      </div>
      {file.status === "ready" && file.summaryRu && (
        <p className="text-xs leading-relaxed text-ink-soft">{file.summaryRu}</p>
      )}
      {file.status === "failed" && <p className="text-xs text-risk">{c.failedNote}</p>}
      <a
        href={src}
        download={file.filename}
        className="inline-flex items-center gap-1 text-xs underline underline-offset-2 hover:text-ink/80"
      >
        {c.download}
      </a>
    </div>
  );
}

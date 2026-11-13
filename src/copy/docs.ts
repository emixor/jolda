/**
 * Слова документных поверхностей — Вскрытие (файл→текст), «Как считаем»
 * (проверенные факты), Архив (библиотека документов), Стол (файл вместо
 * сообщения). Три языка, полный набор для каждого — паттерн files.ts.
 *
 * Отдельный модуль (НЕ в index.ts): параллельные агенты не конфликтуют.
 * Универсальные файловые строки (скачать/удалить/статусы) — в @/copy/files.
 */
export type DocsLocale = "ru" | "kz" | "en";

export interface DocsCopy {
  /* Вскрытие: счёт файлом → текст в поле */
  autopsyFileRead: string;
  autopsyFileEmpty: string;
  autopsyFileEmptyDesc: string;
  autopsyFileFailed: string;
  autopsyFileFailedDesc: string;

  /* «Как считаем»: проверенные факты */
  factsTitle: string;
  factsAsOfLine: string; // {asOf} · {n}
  factsLoading: string;
  factsNote: string;
  factsMore: string; // {n}
  factsLess: string;
  factCatFx: string;
  factCatVat: string;
  factCatDuty: string;
  factCatCorridor: string;
  factCatFee: string;
  factCatCertificate: string;
  factCatNote: string;

  /* Архив: библиотека документов */
  docsTitle: string;
  docsEmpty: string;
  docsAsk: string;
  docsDeleteTitle: string;
  docsDeleteDesc: string; // {name}
  docsDeleteConfirm: string;
  docsDeleteCancel: string;
  docsDeletedToast: string;
  docsDeleteFailedToast: string;

  /* Стол: файл вместо вставленного сообщения */
  composerAttachLabel: string;
  composerFileParsed: string;
  composerFileParsedDesc: string;
  composerFileNoText: string;
  composerFileNoTextDesc: string;
  composerFileFailed: string;
  composerFileFailedDesc: string;
}

const ru: DocsCopy = {
  autopsyFileRead: "Файл прочитан: текст ниже — проверьте перед разбором",
  autopsyFileEmpty: "Файл без текста",
  autopsyFileEmptyDesc: "Не удалось извлечь текст — попробуйте фото чётче или вставьте текст руками",
  autopsyFileFailed: "Файл не прочитался",
  autopsyFileFailedDesc: "Файл сохранён, но текст не извлечён — попробуйте позже или вставьте текст руками",

  factsTitle: "Проверенные факты",
  factsAsOfLine: "Проверено онлайн: {asOf} · {n} фактов с источниками",
  factsLoading: "Проверяю факты…",
  factsNote: "Факты — справочный слой с датой проверки: курсы, ставки, коридоры. Расчёт всегда ведут правила реестра.",
  factsMore: "ещё {n}",
  factsLess: "свернуть",
  factCatFx: "Курсы валют",
  factCatVat: "НДС",
  factCatDuty: "Пошлины",
  factCatCorridor: "Коридоры и сроки",
  factCatFee: "Сборы и платежи",
  factCatCertificate: "Сертификаты",
  factCatNote: "Заметки",

  docsTitle: "Документы",
  docsEmpty: "Пока пусто — загрузите счёт или фото на Вскрытии или в чате Жол",
  docsAsk: "Спросить Жола",
  docsDeleteTitle: "Удалить файл?",
  docsDeleteDesc: "«{name}» исчезнет из библиотеки. Это нельзя отменить.",
  docsDeleteConfirm: "Удалить",
  docsDeleteCancel: "Отмена",
  docsDeletedToast: "Файл удалён",
  docsDeleteFailedToast: "Не удалось удалить файл",

  composerAttachLabel: "или файлом: голосовое, фото счёта, PDF",
  composerFileParsed: "Файл прочитан — поля заполнены",
  composerFileParsedDesc: "Проверьте значения перед расчётом полки.",
  composerFileNoText: "В файле нет текста",
  composerFileNoTextDesc: "Голосовое не распознано или фото не читается — вставьте сообщение руками.",
  composerFileFailed: "Файл не прочитался",
  composerFileFailedDesc: "Попробуйте ещё раз или вставьте текст руками.",
};

const kz: DocsCopy = {
  autopsyFileRead: "Файл оқылды: төмендегі мәтінді талдау алдында тексеріңіз",
  autopsyFileEmpty: "Файлда мәтін жоқ",
  autopsyFileEmptyDesc: "Мәтінді оқи алмадым — фото анығырақ түсіріңіз немесе мәтінді қолмен қойыңыз",
  autopsyFileFailed: "Файл оқылмады",
  autopsyFileFailedDesc: "Файл сақталды, бірақ мәтін алынбады — кейінірек қайталап көріңіз немесе мәтінді қолмен қойыңыз",

  factsTitle: "Тексерілген деректер",
  factsAsOfLine: "Онлайн тексерілген: {asOf} · {n} дерек көзімен",
  factsLoading: "Деректерді тексеріп жатырмын…",
  factsNote: "Деректер — тексеру күні көрсетілген анықтамалық қабат: бағамдар, ставкі, дәліздер. Есептеуді әрдайым тізілім ережелері жүргізеді.",
  factsMore: "тағы {n}",
  factsLess: "жию",
  factCatFx: "Валюталар бағамы",
  factCatVat: "ҚҚС",
  factCatDuty: "Баждар",
  factCatCorridor: "Дәліздер мен мерзімдер",
  factCatFee: "Жинақтар мен төлемдер",
  factCatCertificate: "Сертификаттар",
  factCatNote: "Жазбалар",

  docsTitle: "Құжаттар",
  docsEmpty: "Әзірге бос — Вскрытиеде немесе Жол чатында есеп-шот немесе фото жүктеңіз",
  docsAsk: "Жолдан сұрау",
  docsDeleteTitle: "Файлды жою керек пе?",
  docsDeleteDesc: "«{name}» кітапханадан жоғалады. Бұны қайтару мүмкін емес.",
  docsDeleteConfirm: "Жою",
  docsDeleteCancel: "Болдырмау",
  docsDeletedToast: "Файл жойылды",
  docsDeleteFailedToast: "Файлды жою сәтсіз аяқталды",

  composerAttachLabel: "немесе файлмен: дауыстық хабар, есеп-шот фотосы, PDF",
  composerFileParsed: "Файл оқылды — өрістер толтырылды",
  composerFileParsedDesc: "Полканы есептеу алдында мәндерді тексеріңіз.",
  composerFileNoText: "Файлда мәтін жоқ",
  composerFileNoTextDesc: "Дауыстық танылмады немесе фото оқылмады — хабарламаны қолмен қойыңыз.",
  composerFileFailed: "Файл оқылмады",
  composerFileFailedDesc: "Қайталап көріңіз немесе мәтінді қолмен қойыңыз.",
};

const en: DocsCopy = {
  autopsyFileRead: "File read: text is below — check it before running the autopsy",
  autopsyFileEmpty: "No text in the file",
  autopsyFileEmptyDesc: "Could not extract text — try a sharper photo or paste the text manually",
  autopsyFileFailed: "File not read",
  autopsyFileFailedDesc: "The file is stored, but text was not extracted — try again later or paste the text manually",

  factsTitle: "Verified facts",
  factsAsOfLine: "Checked online: {asOf} · {n} facts with sources",
  factsLoading: "Checking facts…",
  factsNote: "Facts are a reference layer with a check date: rates, duties, corridors. Calculations are always done by registry rules.",
  factsMore: "{n} more",
  factsLess: "Show less",
  factCatFx: "Exchange rates",
  factCatVat: "VAT",
  factCatDuty: "Duty",
  factCatCorridor: "Corridors and timing",
  factCatFee: "Fees and charges",
  factCatCertificate: "Certificates",
  factCatNote: "Notes",

  docsTitle: "Documents",
  docsEmpty: "Nothing yet — upload an invoice or a photo on the Autopsy view or in the Zhol chat",
  docsAsk: "Ask Zhol",
  docsDeleteTitle: "Delete this file?",
  docsDeleteDesc: "“{name}” will disappear from the library. This cannot be undone.",
  docsDeleteConfirm: "Delete",
  docsDeleteCancel: "Cancel",
  docsDeletedToast: "File deleted",
  docsDeleteFailedToast: "Could not delete the file",

  composerAttachLabel: "or by file: voice note, invoice photo, PDF",
  composerFileParsed: "File read — fields filled",
  composerFileParsedDesc: "Check the values before computing the shelf price.",
  composerFileNoText: "No text in the file",
  composerFileNoTextDesc: "The voice note was not recognized or the photo is unreadable — paste the message manually.",
  composerFileFailed: "File not read",
  composerFileFailedDesc: "Try again or paste the text manually.",
};

const MAP: Record<DocsLocale, DocsCopy> = { ru, kz, en };

export function getDocsCopy(locale: DocsLocale): DocsCopy {
  return MAP[locale] ?? ru;
}

/**
 * Реестр источников. Каждый факт в продукте ссылается сюда по id.
 * Статусы: VERIFIED_PRIMARY (первоисточник проверен), VERIFIED_SECONDARY
 * (надёжный вторичный источник), UNVERIFIED (не смогли проверить — серый
 * штрихованный бейдж в UI), STALE (устарело).
 */
export type SourceStatus =
  | "VERIFIED_PRIMARY"
  | "VERIFIED_SECONDARY"
  | "UNVERIFIED"
  | "STALE";

export interface SourceRef {
  id: string;
  title: string;
  url: string;
  date: string;
  status: SourceStatus;
  note?: string;
}

export const SOURCES: SourceRef[] = [
  {
    id: "tax-code-214",
    title: "Налоговый кодекс РК № 214-VIII от 18.07.2025, ст. 503(1)",
    url: "https://adilet.zan.kz/rus/docs/K2500000214",
    date: "2026-11-09",
    status: "VERIFIED_SECONDARY",
    note: "НДС на импорт 16% с 1 января 2026 (ст. 503: ставка применяется к облагаемому обороту и облагаемому импорту). Кодекс действует с 01.01.2026.",
  },
  {
    id: "tax-code-vat-base",
    title: "Налоговый кодекс РК № 214-VIII от 18.07.2025, ст. 466(1)",
    url: "https://adilet.zan.kz/rus/docs/K2500000214",
    date: "2026-11-09",
    status: "VERIFIED_SECONDARY",
    note: "Ст. 466 «Размер облагаемого импорта»: ТС + пошлины + сборы, без самого НДС. Что именно из сборов входит — подтверждает брокер.",
  },
  {
    id: "eaeu-customs-value",
    title: "ТК ЕАЭС, определение таможенной стоимости по стоимости сделки",
    url: "https://docs.eaeunion.org",
    date: "2026-11-09",
    status: "VERIFIED_SECONDARY",
    note: "ТС = цена товара + транспорт и страховка до прибытия на таможенную территорию ЕАЭС. Доставка после очистки — не входит.",
  },
  {
    id: "budget-2026-mrp",
    title: "Закон РК № 239-VIII от 08.12.2025 «О республиканском бюджете на 2026–2028 годы», ст. 7",
    url: "https://adilet.zan.kz/rus/docs/Z2500000239",
    date: "2026-11-09",
    status: "VERIFIED_SECONDARY",
    note: "МРП 2026 = 4 325 ₸ (ст. 7, п. 4).",
  },
  {
    id: "decree-171-fees",
    title: "Постановление Правительства РК № 171 от 05.04.2018 (в ред. № 631 от 02.08.2023)",
    url: "https://adilet.zan.kz",
    date: "2026-11-09",
    status: "VERIFIED_SECONDARY",
    note: "Сбор за декларацию: 6 МРП = 25 950 ₸, не зависит от стоимости партии.",
  },
  {
    id: "eec-110-apparel",
    title: "Решение Совета ЕЭК № 110 от 09.09.2026 (в силе 01.11.2026–30.09.2027)",
    url: "https://docs.eaeunion.org/documents/461/10980/",
    date: "2026-11-09",
    status: "VERIFIED_SECONDARY",
    note: "«Шок apparel»: комбинированные ставки на одежду — 15%, но не менее €1,50–2,25/кг по кодам. Плюс Решение Коллегии ЕЭК № 131 от 21.09.2026.",
  },
  {
    id: "cis-fta-uz",
    title: "Договор о зоне свободной торговли СНГ + сертификат происхождения СТ-1",
    url: "https://cis.minsk.by",
    date: "2026-11-09",
    status: "UNVERIFIED",
    note: "Узбекское происхождение с СТ-1 — 0% пошлины, по нашим данным. НЕ ПРОВЕРЕНО по первоисточнику: список изъятий и правила происхождения подтверждает брокер. Без сертификата — резервный тариф.",
  },
  {
    id: "eaeu-china-no-pref",
    title: "Соглашение ЕАЭС–Китай: тарифных преференций нет",
    url: "https://docs.eaeunion.org",
    date: "2026-11-09",
    status: "VERIFIED_SECONDARY",
    note: "Китайская поставка скидки по преференции не даёт. Никогда.",
  },
  {
    id: "spot-uz-queue",
    title: "spot.uz: очередь до 25 км на Б. Конысбаевой (~3 ноября 2026)",
    url: "https://spot.uz",
    date: "2026-11-03",
    status: "VERIFIED_SECONDARY",
    note: "Перевозчики: до трёх суток ожидания. КГД: не каждая машина, до 1 500 машин/сутки против проектных 1 000.",
  },
  {
    id: "spot-uz-ennavbat",
    title: "spot.uz: электронная очередь E-navbat на Ялламе с 17.03.2026",
    url: "https://spot.uz",
    date: "2026-03-17",
    status: "VERIFIED_SECONDARY",
  },
  {
    id: "spot-uz-syrdarya",
    title: "spot.uz: Сырдарья — более 9 200 фур за сентябрь 2026, +10% год к году",
    url: "https://spot.uz",
    date: "2026-09-28",
    status: "VERIFIED_SECONDARY",
    note: "Примерно одна фура каждые четыре минуты.",
  },
  {
    id: "kgd-kaplanbek",
    title: "КГД: посты Капланбек и Навои в тестовом режиме с января 2025",
    url: "https://kgd.gov.kz",
    date: "2025-01-15",
    status: "VERIFIED_SECONDARY",
  },
  {
    id: "spot-uz-gishtkuprik",
    title: "spot.uz: Жибек Жолы/Гишт-Куприк закрыт на реконструкцию с 05.02.2025",
    url: "https://spot.uz",
    date: "2026-10-21",
    status: "VERIFIED_SECONDARY",
    note: "Министр финансов 21.10.2026: пешеходная модернизация к концу октября; 70 000 пешеходов и 200 автобусов в сутки (проект).",
  },
  {
    id: "dostyk-lottery",
    title: "Total.kz, 04.11.2026: бизнес жалуется на завышенные тарифы при перегрузке контейнеров на станции Достык",
    url: "https://total.kz/ru/news/biznes/na_zavishennie_tarifi_pri_peregruzke_konteinerov_na_stantsii_dostik_zhaluutsya_biznesmeni_date_2026_11_04_13_44_05",
    date: "2026-11-04",
    status: "VERIFIED_SECONDARY",
    note: "$205–235 за контейнер (DostykTransTerminal) против ≤$90 по договорам (Кедентранссервис, Атасу и др.); контейнеры перенаправляют без согласия владельцев. Октябрь: ~3 720 контейнеров, ~1 534 — в дорогой терминал. Депутатский запрос в Генпрокуратуру и Минтранс.",
  },
  {
    id: "middle-corridor-stats",
    title: "Средний коридор (ТМТМ): сводка 2024–2026",
    url: "https://www.sk.kz/transport-logistics.html",
    date: "2026-10-05",
    status: "VERIFIED_SECONDARY",
    note: "4,5 млн т (2024) → 4,1 млн т (2025); контейнеры 56,5 тыс. → 77 тыс. TEU; янв–авг 2026 ~44,2 тыс. TEU, +58%; транзит с ~38 до 13–17 суток. Токаев: девять месяцев +30% грузов, +90% транзита.",
  },
  {
    id: "nbk-base-rate",
    title: "Базовая ставка НБК 16,75% (с 24.07.2026, по одному источнику)",
    url: "https://nationalbank.kz",
    date: "2026-11-09",
    status: "UNVERIFIED",
    note: "Всегда берите текущую ставку. Для отсрочки: ставка/360 за день.",
  },
  {
    id: "nbk-rates",
    title: "НБК: официальные курсы (RSS)",
    url: "https://nationalbank.kz/rss/rates_all.xml",
    date: "2026-11-09",
    status: "VERIFIED_SECONDARY",
    note: "Ориентир USD ≈ 453,64 ₸ на 03.11.2026. В продукте — курс-допущение, не биржа.",
  },
  {
    id: "koap-551",
    title: "КоАП РК (Кодекс № 235-V от 05.07.2014), ст. 551: недостоверное декларирование",
    url: "https://adilet.zan.kz/rus/docs/K1400000235",
    date: "2026-11-09",
    status: "VERIFIED_SECONDARY",
    note: "25% от неуплаченного, 50% при повторе в течение года.",
  },
  {
    id: "eaeu-cc-release",
    title: "ТК ЕАЭС ст. 119, 136: сроки выпуска и момент уплаты",
    url: "https://docs.eaeunion.org",
    date: "2026-11-09",
    status: "VERIFIED_SECONDARY",
    note: "Выпуск 4 часа / 1 рабочий день; платежи — до выпуска.",
  },
  {
    id: "tanba-footwear",
    title: "«Танба»: маркировка обуви действует; импортёров предупреждали в июне 2026",
    url: "https://tanba.kz",
    date: "2026-06-20",
    status: "VERIFIED_SECONDARY",
  },
  {
    id: "model-assumption",
    title: "Допущение модели JOLDA",
    url: "https://jolda.example",
    date: "2026-11-09",
    status: "UNVERIFIED",
    note: "Число не из источника, а из нашей модели. Редактируется в интерфейсе.",
  },
];

export function getSource(id: string): SourceRef | undefined {
  return SOURCES.find((s) => s.id === id);
}

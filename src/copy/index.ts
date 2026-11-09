/**
 * Слова интерфейса. Русский — полный. Казахский — хром: рамка, герой,
 * вердикты, кнопки (длинные фразы остаются русскими: плохой казахский
 * хуже русского). Английский — для гостя-жюри.
 */

export type Locale = "ru" | "kz" | "en";

type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

const ru = {
  brand: "JOLDA",
  tagline: "Цена на полке — до того, как фура тронется",
  city: "Шымкент",
  nav: {
    desk: "Стол",
    corridor: "Шекара",
    autopsy: "Вскрытие",
    method: "Как считаем",
    archive: "Архив",
  },
  weather: {
    title: "Погода коридоров",
    asOf: "сводка на 9 ноября 2026, по открытым сообщениям, не телеметрия",
    strain: { high: "напряжённо", moderate: "умеренно", closed: "закрыт" },
    queue: "очередь",
    hours: "ч",
    terminalSpread: "разброс терминала",
    perShipment: "за партию",
    officialCaveat: "Официальная оговорка",
    report: "Сообщить очередь",
    confidence: { model: "модель", medium: "средняя достоверность" },
  },
  composer: {
    title: "Сообщение поставщика",
    hint: "Вставьте как есть: китайский, узбекский, WhatsApp-тон. Извлекатель разберёт что сможет, остальное заполните руками.",
    storiesLabel: "Истории",
    calculate: "Посчитать полку",
    recalculating: "Считаю…",
    fields: {
      origin: "Откуда",
      originCN: "Китай",
      originUZ: "Узбекистан",
      goods: "Что везём",
      pieces: "Штук",
      kg: "Вес, кг",
      value: "Товар",
      currency: "Валюта",
      incoterm: "Инкотерм",
      originCert: "Сертификат происхождения (СТ-1)",
      insurance: "Страховка 0,35%",
      ceiling: "Потолок базара, ₸ за единицу",
      ceilingHint: "Сколько рынок выдержит. Пусто — сравниваем только с маржой.",
      margin: "Маржа, %",
      post: "Пост",
      lastMile: "Последняя миля, $",
    },
    certOn: "сертификат будет",
    certOff: "нет сертификата",
    dapWarning: "DAP — это не «под ключ». Пошлина и НДС всё ещё ваши.",
    exwWarning: "EXW: деньги уходят раньше всех.",
    readByModel: "Модель прочитала",
    readLocally: "разобрал извлекатель",
    parsed: "Поля заполнены из сообщения",
    advanced: "Ещё допущения",
  },
  fork: {
    title: "Развилка: код решает",
    subtitle: "Два-три кода, между ними — тенге.",
    footnote: "Это развилка для решения, не классификация. Код подтверждает брокер.",
    delta: "дельта к дешёвому",
    pick: "Выберите строку каталога",
    pickHint: "Извлекатель не угадал — выберите руками.",
    prettyPercent: "А если «спортивная одежда» (10%)?",
    combinedNote: "С 1 ноября это худи могут обложить по килограмму, а не по проценту.",
  },
  routes: {
    title: "Коридоры",
    winnerBadge: "эта полка живая",
    shelf: "полка",
    perPiece: "₸/шт",
    perKg: "₸/кг",
    suggested: "цена с маржой",
    freight: "фрахт",
    arrival: "прибытие",
    days: "дн",
    details: "Водопад",
    hideDetails: "Свернуть",
    inapplicable: "не для этого происхождения",
    terminalLottery: "терминальная лотерея",
    co2: "след углерода (модель)",
    postSwitch: "Другой пост",
    eta: "P10 · P50 · P90",
  },
  waterfall: {
    title: "Каждый тенге от фабрики до полки",
    lines: {
      goods: "Товар",
      freight: "Фрахт до границы ЕАЭС",
      insurance: "Страховка",
      customsValue: "Таможенная стоимость",
      duty: "Пошлина",
      fee: "Сбор за декларацию",
      vat: "НДС",
      terminal: "Терминал",
      broker: "Брокер",
      lastMile: "Последняя миля до Шымкента",
      queueIdle: "Простой на границе",
      delayRisk: "Резерв срока",
      spoilage: "Порча",
    },
    included: "уже в цене поставщика",
    ghost: "ложь старой таблицы (12%)",
    formula: "Формула",
    total: "Итого партия",
    shelf: "Полка за единицу",
    sumCheck: "Сумма строк = итог, округление по строке",
  },
  verdicts: {
    SELLS: "ПРОДАЁТСЯ",
    TIGHT: "ВПРИТЫК",
    NO_SELL: "НЕ ПРОДАЁТСЯ",
    BURN: "СГОРИТ",
  } as Record<string, string>,
  verdictExplain: {
    SELLS: "помещается в потолок рынка",
    TIGHT: "в пределах 5% над потолком — дышать нечем",
    NO_SELL: "выше потолка больше чем на 5%",
    BURN: "очередь длиннее 48 часов — груз не переживёт",
  } as Record<string, string>,
  preflight: {
    title: "Префлайт: что остановит фуру",
    have: "есть",
    none: "нет",
    unknown: "не знаю",
    blocking: "блокирует",
    warning: "риск",
    info: "справка",
    redsLeft: "красных осталось",
    unknownCounts: "«не знаю» считается риском, а не зачётом",
  },
  promise: {
    title: "Обещание клиенту",
    create: "Заморозить обещание",
    frozen: "Обещание заморожено",
    clientFace: "Показать клиенту",
    ownerFace: "Это только мне",
    copy: "Скопировать текст",
    copied: "Скопировано — вставляйте в WhatsApp",
    validUntil: "действительно 48 часов",
    included: "В цену включено",
    excluded: "Не включено",
    assumptions: "Допущения",
    fingerprint: "Отпечаток",
    priceLabel: "Цена для вас",
    costLabel: "Себестоимость полки",
    marginLabel: "Маржа при этой цене",
    clientPrice: "Цена для клиента, ₸",
    share: "Ссылка на обещание",
    saveFail: "Не сохранилось на сервер — обещание живёт в этом браузере",
  },
  calendar: {
    title: "Календарь кошелька",
    trap: "деньги спят",
    deferral: "Отсрочка платежа",
    days30: "30 дней",
    days180: "180 дней",
    interestFree: "без процентов — только по пяти основаниям ТК",
  },
  pulse: {
    title: "Пульс",
    nothing: "Красных нет. Редкость — наслаждайтесь.",
  },
  whatIf: {
    title: "Что если",
    exw: "Цена EXW, ¥/шт",
    ceiling: "Потолок, ₸",
    usd: "USD/₸",
    freight: "Ж/д фрахт, $/кг",
    breakeven: "Полка живая при EXW ≤",
    reset: "Вернуть как было",
  },
  autopsyView: {
    title: "Вскрытие счёта",
    selectPromise: "Обещание",
    invoiceLabel: "Счёт экспедитора",
    run: "Разобрать",
    clean: "Флагов нет",
    promised: "обещали",
    came: "пришло",
    diff: "разница",
    netShift: "вас тихо подвинули на",
    dutyGap: "риск доплаты по пошлине",
    phantom: "призрак",
    dispute: "Спорное письмо экспедитору",
    explain: "Абзац для разговора",
    noPromise: "Сначала заморозьте обещание на Столе",
  },
  corridorView: {
    title: "Три коридора",
    subtitle: "Шымкент в центре. Клик по пути — вернуться к расчёту.",
    middleTitle: "Средний коридор — контекст, не продукт",
    posts: "Посты",
  },
  method: {
    title: "Как считаем",
    lead: "Модель читает сообщение и объясняет цифры. Цифры считает программа, которую можно проверить.",
    formulas: "Формулы",
    sacred1: "Комбинированная пошлина (священный пример)",
    sacred2: "НДС (священный пример, без сбора)",
    golden: "Золотой тест с базы НДС (ст. 466(1))",
    sources: "Откуда факты",
    model: "Что такое тариф-модель",
    modelExplain:
      "Фрахт, терминал, брокер и курсы — допущения для расчёта, а не рыночные котировки. Они видны, редактируются и подписаны «модель». Замена на реальную ставку экспедитора — вопрос одного JSON.",
    ai: "Граница ИИ",
    aiAllowed:
      "Модель может: читать сообщение поставщика, объяснять развилку, переписывать абзац вскрытия — не меняя цифры.",
    aiForbidden:
      "Модель не может: назначать ставку, выбирать маршрут, вставлять код вне каталога, быть нужной для демо.",
    refuses: "Чего продукт сознательно не делает",
    refusesList: [
      "Не подсказывает занизить стоимость или код — это штраф 25–50%",
      "Не декларирует за вас — ASTANA-1 не наша работа",
      "Не обещает «гарантированную пошлину» — ставки с датой и источником",
      "Не притворяется телеметрией границы — сводка по открытым сообщениям",
      "Не даёт юридических заключений — код подтверждает брокер",
    ],
    disclaimer:
      "Информационная оценка, не юридическая и не таможенная консультация. Черновики документов.",
  },
  archive: {
    title: "Архив обещаний",
    empty: "Обещаний пока нет. Заморозьте первое на Столе.",
    localOnly: "живёт в этом браузере",
    server: "на сервере",
  },
  jol: {
    name: "Жол",
    title: "Жол — помощник, который не врёт цифрами",
    placeholder: "Спросите про полку, код, очередь, счёт…",
    send: "Спросить",
    offline: "Жол отвечает заготовками — модель недоступна, цифры те же",
    greeting:
      "Сәлем. Я Жол. Спрашивайте про полку, развилку кодов, очередь на постах или счёт экспедитора. Цифры беру из расчёта на экране — своих у меня нет.",
    suggested: [
      "Почему ж/д дешевле по фрахту, но дороже по полке?",
      "Что остановит фуру на префлайте?",
      "На сколько нас подвинули в счёте?",
    ],
  },
  footer: {
    rights: "Информационная оценка, не таможенная консультация. Код подтверждает брокер.",
    asOf: "Ставки и сводка:",
    demo: "DEMO",
  },
  common: {
    cancel: "Отмена",
    close: "Закрыть",
    copy: "Копировать",
    copied: "Скопировано",
    loading: "Секунду…",
  },
  drafts: {
    delayTitle: "Написать клиенту, что опаздывает",
    delayBody:
      "Здравствуйте! По винограду новости: очередь на границе длиннее планируемой, машина стоит. Пока ставлю новую дату: {date}. Если не успеем — скажу честно, деньги верну. Простите за сдвиг.",
    disputeTitle: "Спорное письмо экспедитору",
  },
};

export type Copy = typeof ru;

/** Казахский: хром и герои. Всё, в чём не уверены, остаётся русским. */
const kz: DeepPartial<Copy> = {
  tagline: "Полка бағасы — көлік жолға шықпас бұрын",
  nav: {
    desk: "Жүк",
    corridor: "Шекара",
    method: "Қалай есептейміз",
    archive: "Уәделер",
  },
  verdicts: {
    SELLS: "САТЫЛАДЫ",
    TIGHT: "ШЕКТЕС",
    NO_SELL: "САТЫЛМАЙДЫ",
    BURN: "ШИРИДІ",
  },
  composer: {
    calculate: "Полканы есептеу",
    storiesLabel: "Оқиғалар",
  },
  promise: {
    title: "Клиентке уәде",
    create: "Уәдені мұздату",
    copy: "Мәтінді көшіру",
  },
  routes: { title: "Бағыттар" },
  preflight: { title: "Құжаттар: фураны тоқтататын нәрсе" },
  method: { title: "Қалай есептейміз" },
  archive: { title: "Уәде мұрағаты" },
  footer: {
    rights: "Ақпараттық бағалау, кеден консультациясы емес. Кодты брокер растайды.",
  },
};

/** Английский для гостя-жюри. */
const en: DeepPartial<Copy> = {
  tagline: "The shelf price — before the truck moves",
  nav: {
    desk: "Desk",
    corridor: "Border",
    autopsy: "Autopsy",
    method: "Method",
    archive: "Promises",
  },
  verdicts: {
    SELLS: "SELLS",
    TIGHT: "TIGHT",
    NO_SELL: "NO SELL",
    BURN: "BURNS",
  },
  composer: { calculate: "Compute the shelf" },
  routes: { title: "Corridors" },
  method: { title: "How we compute" },
  archive: { title: "Promise archive" },
};

function deepMerge<T>(base: T, overlay: DeepPartial<T> | undefined): T {
  if (!overlay) return base;
  const out = { ...(base as object) } as Record<string, unknown>;
  for (const [k, v] of Object.entries(overlay as Record<string, unknown>)) {
    const bv = (base as Record<string, unknown>)[k];
    if (v && typeof v === "object" && !Array.isArray(v) && bv && typeof bv === "object") {
      out[k] = deepMerge(bv, v as DeepPartial<typeof bv>);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}

const COPIES: Record<Locale, Copy> = {
  ru,
  kz: deepMerge(ru, kz),
  en: deepMerge(ru, en),
};

export function getCopy(locale: Locale): Copy {
  return COPIES[locale] ?? ru;
}

export const LOCALES: Array<{ id: Locale; label: string }> = [
  { id: "ru", label: "RU" },
  { id: "kz", label: "KZ" },
  { id: "en", label: "EN" },
];

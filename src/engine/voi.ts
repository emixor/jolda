/**
 * Ценность информации: «Спросите сначала».
 *
 * Она пишет поставщику «сколько стоит доставка?» — и узнаёт через две недели,
 * что отсутствующий брутто-вес стоил ей 20 000 ₸. Движок знает, какие вводные
 * плавают, и меряет РАЗМАХ полки на каждом: варьируем одно поле — остальное
 * честно пересчитывается тем же движком. Топ-3 по размаху становится
 * шаблонами вопросов (RU/EN) для WhatsApp — без единой цифры в тексте:
 * цифры знает движок, вопрос задаёт человек.
 */
import { computeLanded, type LandedOverrides } from "./landed";
import { CATALOG } from "./data";
import type { Shipment } from "./types";

export type VoiFieldKey =
  | "volumeM3"
  | "chargeableKg"
  | "originCertState"
  | "catalogRowId"
  | "incotermPlace"
  | "unitPrice";

export interface VoiQuestion {
  fieldKey: VoiFieldKey;
  /** Заголовок для карточки. */
  titleRu: string;
  /** Размах полки на этом поле, ₸/ед. */
  swingKzt: number;
  /** Размах на партию, ₸. */
  swingTotalKzt: number;
  /** Вопрос поставщику (RU) — без цифр. */
  questionRu: string;
  /** Вопрос поставщику (EN) — без цифр. */
  questionEn: string;
  /** Почему это деньги — одной строкой. */
  whyRu: string;
}

export interface VoiResult {
  /** Отсортировано по размаху: первый — самое дорогое незнание. */
  questions: VoiQuestion[];
  /** Маршрут, на котором мерили размах (победитель базового расчёта). */
  routeId: string;
}

interface FieldProbe {
  key: VoiFieldKey;
  /** Сценарии поля: размах = max−min полки по сценариям на маршруте-победителе. */
  variants: (s: Shipment) => Shipment[];
  titleRu: string;
  questionRu: string;
  questionEn: string;
  whyRu: string;
  /** Применимо ли поле к этой партии. */
  applies: (s: Shipment) => boolean;
}

const PROBES: FieldProbe[] = [
  {
    key: "volumeM3",
    applies: (s) => s.volumeM3 == null || s.volumeM3 > 0,
    variants: (s) => [
      { ...s, volumeM3: s.volumeM3 != null ? Math.round(s.volumeM3 * 0.75 * 100) / 100 : 0.1 },
      { ...s, volumeM3: s.volumeM3 != null ? Math.round(s.volumeM3 * 1.35 * 100) / 100 : 3 },
    ],
    titleRu: "Объём партии",
    questionRu:
      "Подскажите точный объём партии в кубах по упаковке — и сколько коробок выходит?",
    questionEn:
      "Could you tell me the exact volume of the batch in cubic meters by packaging — and how many boxes that is?",
    whyRu:
      "Объём — это объёмный вес фрахта и доля контейнера на терминале: он же решает, какой коридор живой.",
  },
  {
    key: "chargeableKg",
    applies: () => true,
    variants: (s) => [
      { ...s },
      { ...s, chargeableKg: Math.round(s.chargeableKg * 1.12 * 100) / 100 },
    ],
    titleRu: "Вес брутто по упаковочному листу",
    questionRu:
      "Пришлите упаковочный лист с весом брутто — и, если можно, фото весов при погрузке?",
    questionEn:
      "Could you send the packing list with gross weight — and a photo of the scales at loading, if possible?",
    whyRu:
      "Перевес против декларации — это пересчёт специфической пошлины и лишние деньги на границе.",
  },
  {
    key: "catalogRowId",
    applies: (s) => {
      const row = CATALOG.find((r) => r.id === s.catalogRowId);
      return Boolean(row?.classificationProvisional);
    },
    variants: (s) => {
      // Классификация предварительная: соседние коды трикотажа дают разные полки.
      const candidates = [s.catalogRowId, "tshirt", "jacket", "sportswear"]
        .map((id) => CATALOG.find((r) => r.id === id))
        .filter((r): r is NonNullable<typeof r> => Boolean(r));
      return candidates.map((r) => ({ ...s, catalogRowId: r.id }));
    },
    titleRu: "Состав ткани (код ТН ВЭД)",
    questionRu:
      "Какой состав ткани и плотность трикотажа? От этого зависит код и ставка пошлины.",
    questionEn:
      "What is the fabric composition and knit density? The HS code and duty rate depend on it.",
    whyRu:
      "Минимум в евро за килограмм против процента — это разные полки на одном и том же товаре.",
  },
  {
    key: "originCertState",
    applies: (s) => s.origin === "UZ" && s.originCertState !== "verified",
    variants: (s) => [
      { ...s, originCertState: "none" as const },
      { ...s, originCertState: "verified" as const },
    ],
    titleRu: "Сертификат СТ-1",
    questionRu:
      "Сертификат происхождения СТ-1 будет готов до выезда? Пришлите скан, как получите.",
    questionEn:
      "Will the ST-1 certificate of origin be ready before departure? Please send a scan once you have it.",
    whyRu:
      "Проверенный СТ-1 снимает пошлину целиком; «обещали» — это резервный тариф в полке.",
  },
  {
    key: "incotermPlace",
    applies: (s) => s.incoterm === "DAP",
    variants: (s) => [{ ...s, lastMileOverrideUsd: 350 }, { ...s, lastMileOverrideUsd: 0 }],
    titleRu: "Граница доставки DAP",
    questionRu:
      "Уточните: доставка включена до какого именно города? Алматы и Шымкент — это разные 700 километров.",
    questionEn:
      "To clarify: delivery is included to which city exactly? Almaty and Shymkent are 700 km apart.",
    whyRu:
      "DAP до «какого-то города» — это последняя миля, которую кто-то должен оплатить. Лучше узнать до, не после.",
  },
  {
    key: "unitPrice",
    applies: (s) => s.unitPrice != null && s.unitPrice > 0,
    variants: (s) => {
      const n = s.pieces || s.chargeableKg;
      const up = s.unitPrice ?? 0;
      const up8 = Math.round(up * 1.08 * 100) / 100;
      return [
        { ...s, unitPrice: up, goodsValue: Math.round(up * n * 100) / 100 },
        { ...s, unitPrice: up8, goodsValue: Math.round(up8 * n * 100) / 100 },
      ];
    },
    titleRu: "Цена за единицу",
    questionRu:
      "Цена за штуку фиксируется в инвойсе на дату оплаты? Если курс поменяется — пересчитываете?",
    questionEn:
      "Is the unit price fixed in the invoice at the payment date? Do you recalculate if the exchange rate moves?",
    whyRu:
      "Цена товара входит в таможенную стоимость — от неё считаются и пошлина, и НДС.",
  },
];

/** Главная функция: партия → топ вопросов по размаху полки. */
export function voiQuestions(
  shipment: Shipment,
  overrides?: LandedOverrides,
  opts?: { max?: number },
): VoiResult | null {
  const base = computeLanded(shipment, overrides);
  const winner = base.quotes.find((q) => q.isWinner) ?? base.quotes[0];
  if (!winner || !winner.applicable) return null;
  const units = winner.units || 1;

  const measured: VoiQuestion[] = [];
  for (const probe of PROBES) {
    if (!probe.applies(shipment)) continue;
    // Размах меряем на БАЗОВОМ маршруте-победителе: вопрос про вводные,
    // а не про пересортицу коридоров.
    const shelves = probe
      .variants(shipment)
      .map((v) => {
        const l = computeLanded(v, overrides);
        return l.quotes.find((q) => q.routeId === winner.routeId)?.shelfCostPerUnit;
      })
      .filter((x): x is number => typeof x === "number");
    if (shelves.length < 2) continue;
    const swing = Math.max(...shelves) - Math.min(...shelves);
    if (swing <= 0) continue; // нулевой размах не спрашивают — нечего
    measured.push({
      fieldKey: probe.key,
      titleRu: probe.titleRu,
      swingKzt: swing,
      swingTotalKzt: swing * units,
      questionRu: probe.questionRu,
      questionEn: probe.questionEn,
      whyRu: probe.whyRu,
    });
  }

  // Стабильный порядок: размах ↓, потом поле по алфавиту — детерминизм для теста.
  measured.sort((a, b) => b.swingKzt - a.swingKzt || (a.fieldKey < b.fieldKey ? -1 : 1));

  return {
    questions: measured.slice(0, opts?.max ?? 3),
    routeId: winner.routeId,
  };
}

/** Текст «одним сообщением» для копирования в WhatsApp — без цифр. */
export function voiWhatsAppText(result: VoiResult): string {
  const list = result.questions.map((q, i) => `${i + 1}. ${q.questionRu}`).join("\n");
  return `Здравствуйте! Чтобы посчитать доставку точно, уточните, пожалуйста:\n${list}`;
}

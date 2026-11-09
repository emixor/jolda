/**
 * Инкотермы. Меняют, КТО платит строку водопада, а не существование строки.
 * EXW — платим всё сами, деньги уходят раньше всех.
 * FCA — поставщик передал перевозчику, фрахт всё равно наш.
 * DAP — фрахт уже в цене поставщика, НЕ дублируем; но пошлина, НДС,
 * сбор и последняя миля — всё ещё наши. DAP — это не «под ключ».
 */
import type { Incoterm, WaterfallLine } from "./types";

export interface IncotermRule {
  /** Доля фрахта, входящая в таможенную стоимость (остальное — пост-очистка). */
  freightInCustomsValue: boolean;
  freightIncludedInGoods: boolean;
  terminalIncludedInGoods: boolean;
  paySupplierMomentRu: string;
  warnRu?: string;
}

export const INCOTERMS: Record<Incoterm, IncotermRule> = {
  EXW: {
    freightInCustomsValue: true,
    freightIncludedInGoods: false,
    terminalIncludedInGoods: false,
    paySupplierMomentRu: "сегодня — товар + фрахт",
    warnRu: "EXW: деньги уходят раньше всех. Самая длинная ловушка капитала.",
  },
  FCA: {
    freightInCustomsValue: true,
    freightIncludedInGoods: false,
    terminalIncludedInGoods: false,
    paySupplierMomentRu: "в момент передачи перевозчику (товар), фрахт — по счёту",
  },
  DAP: {
    freightInCustomsValue: false, // фрахт зашит в цену товара
    freightIncludedInGoods: true,
    terminalIncludedInGoods: true,
    paySupplierMomentRu: "при получении — товарная часть цены",
    warnRu:
      "DAP — это не «под ключ». Пошлина и НДС всё ещё ваши. И «Алматы» в DAP — не Шымкент.",
  },
};

export const INCOTERM_GLOSS_RU: Record<Incoterm, string> = {
  EXW: "забираете сами со склада поставщика",
  FCA: "поставщик передаёт перевозчику",
  DAP: "доставлено до места, но не растаможено",
};

/** Пометить строки, уже сидящие в цене поставщика. */
export function markIncludedLines(lines: WaterfallLine[], incoterm: Incoterm): WaterfallLine[] {
  const rule = INCOTERMS[incoterm];
  return lines.map((l) => {
    if (l.key === "freight" || l.key === "insurance") {
      return { ...l, includedInGoods: rule.freightIncludedInGoods };
    }
    if (l.key === "terminal" || l.key === "queueIdle") {
      return { ...l, includedInGoods: rule.terminalIncludedInGoods };
    }
    return l;
  });
}

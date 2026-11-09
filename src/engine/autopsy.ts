/**
 * Вскрытие: счёт экспедитора против замороженного обещания.
 * Парсер счёта — детерминированный (строки «метка … сумма ₸»).
 * Диф — детерминированный всегда, независимо от того, кто распарсил текст.
 * Модель может переписать абзац — но не цифры (числовая верность проверяется).
 *
 * Честность перерасчёта: пошлина/НДС пересчитываются по ТЕМ ЖЕ правилам,
 * которыми считалась полка — с инкотермом обещания (DAP не добавляет фрахт
 * в ТС), со страховкой, с перевесом UZ-ставки за 1500 кг. Честный счёт
 * флагов не получает — иначе «вскрытие» само становится доносчиком.
 */
import { CATALOG, declarationFeeKzt } from "./data";
import { computeDuty } from "./duty";
import { computeVat } from "./vat";
import { convertToKzt, roundKzt } from "./money";
import type {
  AutopsyFlag,
  AutopsyResult,
  InvoiceLine,
  ParsedInvoice,
  PromiseRecord,
  Shipment,
} from "./types";

const CATEGORY_PATTERNS: Array<{ category: InvoiceLine["category"]; re: RegExp }> = [
  { category: "freight", re: /фрахт|перевозк|доставка|карго|freight/i },
  { category: "terminal", re: /терминал|погрузк|выгрузк|перегрузк|handling|таможенн.{0,12}(?:обработк|сбор)/i },
  { category: "duty", re: /пошлин|duty/i },
  { category: "vat", re: /ндс|vat/i },
  { category: "fee", re: /сбор за деклараци|декларационн|таможенн.{0,20}сбор за/i },
  // Простой/очередь — своя категория: это обещанная строка UZ-маршрута,
  // а не призрак. До generic-«услуг», чтобы «услуги простоя» не ушли брокеру.
  { category: "queueIdle", re: /простой|простаивани|очеред|стоянка/i },
  { category: "broker", re: /брокер|таможенн.{0,20}представител|услуг/i },
  { category: "lastMile", re: /последн.{0,4} миля|по городу|доставк.{0,12}склад|внутренняя доставк/i },
  { category: "total", re: /итого|всего|total/i },
];

function classify(label: string): InvoiceLine["category"] {
  // Сбор за декларацию проверяем ДО generic «сбор» и «документ»,
  // чтобы не поймать его в фантомы.
  if (/сбор за деклараци/i.test(label)) return "fee";
  for (const { category, re } of CATEGORY_PATTERNS) {
    if (re.test(label)) return category;
  }
  return "unknown";
}

const DOT_LEADERS = /[.\u2026\u00b7·]{2,}\s*|\s{3,}/;
const AMOUNT_RE = /([\d\s\u00a0\u2009]+)[.,]?(\d{0,2})?\s*(₸|KZT|тенге|тг)?\s*$/i;

/**
 * Похоже ли на строку счёта с суммой: точки-лидеры, двойной пробел,
 * маркер валюты или сумма с пробельными разрядами («71 500»).
 * Дату «04.11.2026» в конце строки это НЕ ловит — там нет ни маркера, ни разрядов.
 */
function looksLikeAmountLine(line: string): boolean {
  if (DOT_LEADERS.test(line) || /\s{2,}/.test(line)) return true;
  if (/₸|kzt|тенге|тг/i.test(line)) return true;
  if (/\d[\u00a0\u2009 ]\d{3}\D*$/.test(line)) return true; // 71 500 без ₸
  return false;
}

/** Детерминированный парсер формата «Метка ....... 123 456 ₸». */
export function parseInvoice(text: string): ParsedInvoice {
  const lines = text.split(/\r?\n/);
  const out: InvoiceLine[] = [];
  let totalLineKzt: number | null = null;
  let weightKg: number | null = null;
  let title = "";

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    const weightMatch = line.match(/вес[^:]*:\s*([\d\s\u00a0\u2009.,]+)\s*кг/i);
    if (weightMatch) {
      weightKg = Number(weightMatch[1].replace(/[\s\u00a0\u2009]/g, "").replace(",", "."));
      continue;
    }

    const amountMatch = line.match(AMOUNT_RE);
    if (!amountMatch || !looksLikeAmountLine(line)) {
      if (!title && /сч[её]т|invoice/i.test(line)) title = line;
      continue;
    }

    const intPart = amountMatch[1].replace(/[\s\u00a0\u2009]/g, "");
    const frac = amountMatch[2] ? `.${amountMatch[2]}` : "";
    const amount = Number(`${intPart}${frac}`);
    if (!Number.isFinite(amount) || amount === 0) continue;

    const label = line
      .replace(AMOUNT_RE, "")
      .replace(DOT_LEADERS, " ")
      .replace(/[.\u2026\u00b7·]+$/, "")
      .trim();
    // Без буквенной метки это не строка счёта (защита от дат и обрывков).
    if (!/[a-zа-яё]{2,}/i.test(label)) continue;

    const category = classify(label);
    if (category === "total") {
      totalLineKzt = roundKzt(amount);
      continue;
    }
    out.push({ label, amountKzt: roundKzt(amount), category });
  }

  const linesSumKzt = out.reduce((s, l) => s + l.amountKzt, 0);
  return { title: title || "Счёт", lines: out, totalLineKzt, linesSumKzt, weightKg };
}

function recomputeDutyVat(
  promise: PromiseRecord,
  invoiceWeightKg: number | null,
): { dutyKzt: number; vatKzt: number } {
  // Пересчитываем пошлину и НДС на данных САМОГО счёта: вес из накладной
  // плюс товары/фрахт из обещания. Не вычитаем строки из строк.
  // ТС строим по правилу обещания: DAP не добавляет фрахт в ТС,
  // страховка входит, как в движке.
  const ship: Shipment = promise.shipment;
  const goodsKzt = convertToKzt(ship.goodsValue, ship.currency, promise.fx);
  const cv = goodsKzt + promise.freightToBorderKzt + promise.insuranceKzt;
  const kgForDuty = invoiceWeightKg ?? ship.chargeableKg;

  // Достаём строку каталога заново: обещание несёт catalogRowId — этого достаточно.
  const catalogRow = CATALOG.find((r) => r.id === promise.shipment.catalogRowId);
  if (!catalogRow) throw new Error(`catalog row not found: ${promise.shipment.catalogRowId}`);
  const duty = computeDuty(
    catalogRow,
    ship.origin,
    ship.originCertState,
    cv,
    kgForDuty,
    promise.fx,
    promise.weatherAsOf,
  );
  const vat = computeVat(catalogRow.vatRatePct, cv, duty.dutyKzt, 0, declarationFeeKzt());
  return { dutyKzt: duty.dutyKzt, vatKzt: vat.vatKzt };
}

const CAUSES: Record<string, string> = {
  PHANTOM_LINE: "услуга вне договора или «доп. сбор», которого не было в обещании",
  TERMINAL_ABOVE_PROMISED: "терминальная лотерея: перенаправление на дорогой терминал",
  WEIGHT_ABOVE_PROMISED: "вес в декларации отличается от упаковочного листа — проверьте обе бумаги",
  DUTY_RECOMPUTE_MISMATCH: "ставка/вес в декларации отличаются от расчётных — риск доплаты",
  VAT_RECOMPUTE_MISMATCH: "база НДС в счёте отличается от пересчёта — просите расшифровку",
  TOTAL_NOT_SUM_OF_LINES: "арифметика счёта: итог не сходится со строками",
};

function flag(
  code: AutopsyFlag["code"],
  textRu: string,
  amountKzt: number,
  lineLabel?: string,
): AutopsyFlag {
  return { code, textRu, amountKzt, lineLabel, suggestedCauseRu: CAUSES[code] };
}

/** Главная функция вскрытия: обещание + счёт → флаги и «насколько подвинули». */
export function runAutopsy(promise: PromiseRecord, invoiceText: string): AutopsyResult {
  const invoice = parseInvoice(invoiceText);
  const flags: AutopsyFlag[] = [];
  const ship = promise.shipment;

  // Ожидаемые линии — из замороженного обещания (включая «что-если»-курс).
  const promisedFreight = promise.freightKzt;
  const promisedTerminal = promise.terminalKzt;
  const promisedLastMile = promise.lastMileKzt;
  const promisedBroker = promise.brokerKzt;
  const promisedQueueIdle = promise.queueIdleKzt;

  const table: AutopsyResult["table"] = [];
  let netShifted = 0;

  const findLine = (cat: InvoiceLine["category"]) => invoice.lines.find((l) => l.category === cat);

  // 1. Фантомные линии: категория unknown или нет соответствия в обещании.
  for (const l of invoice.lines) {
    if (l.category === "unknown") {
      flags.push(
        flag(
          "PHANTOM_LINE",
          `«${l.label}» — такой строки в обещании не было. Призрак.`,
          l.amountKzt,
          l.label,
        ),
      );
      netShifted += l.amountKzt;
      table.push({ labelRu: l.label, promisedKzt: null, cameKzt: l.amountKzt, diffKzt: null, phantom: true });
    }
  }

  // 2. Терминал выше обещанного максимума.
  const terminalLine = findLine("terminal");
  if (terminalLine && promisedTerminal > 0 && terminalLine.amountKzt > promisedTerminal) {
    const diff = terminalLine.amountKzt - promisedTerminal;
    flags.push(
      flag(
        "TERMINAL_ABOVE_PROMISED",
        `Терминал: обещали максимум ${promisedTerminal} ₸, пришло ${terminalLine.amountKzt} ₸.`,
        diff,
        terminalLine.label,
      ),
    );
    netShifted += diff;
    table.push({
      labelRu: terminalLine.label,
      promisedKzt: promisedTerminal,
      cameKzt: terminalLine.amountKzt,
      diffKzt: diff,
      phantom: false,
    });
  }

  // 3. Вес выше обещанного больше чем на 3%.
  if (invoice.weightKg != null && invoice.weightKg > ship.chargeableKg * 1.03) {
    const overPct = ((invoice.weightKg / ship.chargeableKg - 1) * 100).toFixed(1);
    flags.push(
      flag(
        "WEIGHT_ABOVE_PROMISED",
        `Вес по накладной ${invoice.weightKg} кг против обещанных ${ship.chargeableKg} кг — плюс ${overPct.replace(".", ",")}%. Килограмм в этой игре — деньги.`,
        0,
      ),
    );
  }

  // 4. Пошлина/НДС не сходятся с перерасчётом по данным счёта.
  const { dutyKzt: reDuty, vatKzt: reVat } = recomputeDutyVat(promise, invoice.weightKg);
  const dutyLine = findLine("duty");
  if (dutyLine && Math.abs(dutyLine.amountKzt - reDuty) > 100) {
    flags.push(
      flag(
        "DUTY_RECOMPUTE_MISMATCH",
        `Пошлина в счёте ${dutyLine.amountKzt} ₸, а перерасчёт по весу из этого же счёта даёт ${reDuty} ₸. Разницу — ${Math.abs(reDuty - dutyLine.amountKzt)} ₸ — доплачиваете вы.`,
        reDuty - dutyLine.amountKzt,
      ),
    );
  }
  const vatLine = findLine("vat");
  if (vatLine && Math.abs(vatLine.amountKzt - reVat) > 100) {
    flags.push(
      flag(
        "VAT_RECOMPUTE_MISMATCH",
        `НДС в счёте ${vatLine.amountKzt} ₸, перерасчёт даёт ${reVat} ₸.`,
        reVat - vatLine.amountKzt,
      ),
    );
  }
  const dutyGapKzt = dutyLine ? reDuty - dutyLine.amountKzt : 0;

  // 5. Итог не равен сумме строк — старейший трюк.
  if (invoice.totalLineKzt != null && Math.abs(invoice.totalLineKzt - invoice.linesSumKzt) > 1) {
    const diff = invoice.totalLineKzt - invoice.linesSumKzt;
    flags.push(
      flag(
        "TOTAL_NOT_SUM_OF_LINES",
        `Итог в счёте ${invoice.totalLineKzt} ₸, сумма строк — ${invoice.linesSumKzt} ₸. Разница ${diff} ₸ сидит не в строках, а в вашем кармане.`,
        diff,
      ),
    );
    netShifted += diff;
  }

  // Обычные сравнения (фрахт/брокер/миля/простой) — в таблицу без флагов, если чисто.
  const pushCompare = (
    labelRu: string,
    promised: number,
    cat: InvoiceLine["category"],
  ) => {
    const came = findLine(cat);
    if (came && !table.some((t) => t.labelRu === came.label)) {
      table.push({
        labelRu: labelRu,
        promisedKzt: promised,
        cameKzt: came.amountKzt,
        diffKzt: came.amountKzt - promised,
        phantom: false,
      });
      if (came.amountKzt > promised) netShifted += came.amountKzt - promised;
    }
  };
  pushCompare("Фрахт", promisedFreight, "freight");
  pushCompare("Брокер", promisedBroker, "broker");
  pushCompare("Последняя миля", promisedLastMile, "lastMile");
  if (promisedQueueIdle > 0) {
    pushCompare("Простой на посту", promisedQueueIdle, "queueIdle");
  }

  const paragraphRu = buildParagraph(promise, flags, netShifted, dutyGapKzt);

  return { promise, invoice, flags, netShiftedKzt: netShifted, dutyGapKzt, paragraphRu, table };
}

function buildParagraph(
  promise: PromiseRecord,
  flags: AutopsyFlag[],
  netShifted: number,
  dutyGapKzt: number,
): string {
  if (flags.length === 0) {
    return `Счёт сошёлся с обещанием ${promise.publicId} строка в строку. Так бывает: хороший экспедитор выглядит хорошо, когда у него перед глазами замороженная цифра.`;
  }
  const parts: string[] = [];
  parts.push(
    `Обещание ${promise.publicId} (отпечаток ${promise.fingerprint}) против счёта экспедитора:`,
  );
  for (const f of flags) parts.push(`— ${f.textRu}`);
  if (netShifted > 0) {
    parts.push(
      `Вас тихо подвинули на ${netShifted.toLocaleString("ru-RU")} ₸ — это ${Math.round(netShifted / (promise.shipment.pieces || 1)).toLocaleString("ru-RU")} ₸ на ${promise.unitLabelRu}. Обещание заморожено: расхождение — это разговор с экспедитором, а не ощущение.`,
    );
  }
  if (Math.abs(dutyGapKzt) > 100) {
    parts.push(
      `Отдельно: пошлина, пересчитанная по весу из этого счёта, отличается на ${Math.abs(dutyGapKzt).toLocaleString("ru-RU")} ₸. Это риск доплаты — уточняйте у брокера до выпуска.`,
    );
  }
  return parts.join(" ");
}

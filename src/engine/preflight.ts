/**
 * Префлайт: какие документы могут остановить фуру.
 * Генерируется из docs строки каталога × происхождение × инкотерм × пост.
 * «Не знаю» — это риск, а не зачёт. Прогресс — сколько красных осталось.
 */
import { getCatalogRow } from "./data";
import type { PreflightItem, PreflightResult, Shipment } from "./types";

interface DocDef {
  code: string;
  labelRu: string;
  hintRu: string;
  severity: "blocking" | "warning" | "info";
}

const DOC_DEFS: Record<string, DocDef> = {
  "invoice-packing": {
    code: "invoice-packing",
    labelRu: "Инвойс и упаковочный лист, веса сходятся в пределах 3%",
    hintRu:
      "Разница весов между инвойсом и упаковочным листом больше 3% — повод для досмотра и вопроса на границе.",
    severity: "blocking",
  },
  contract: {
    code: "contract",
    labelRu: "Договор (или счёт-проформа), а не переписка в WhatsApp",
    hintRu:
      "WhatsApp — это не договор. При споре по DAP без договора вы спорите с воздухом.",
    severity: "blocking",
  },
  "photos-before-loading": {
    code: "photos-before-loading",
    labelRu: "Фото товара и упаковки до погрузки",
    hintRu:
      "Единственное доказательство состояния товара до фуры. Пригодится для вскрытия счёта экспедитора.",
    severity: "warning",
  },
  "origin-cert": {
    code: "origin-cert",
    labelRu: "Сертификат происхождения СТ-1 (для нулевой пошлины)",
    hintRu:
      "Без СТ-1 пошлина по узбекскому товару станет ненулевой. Китайский товар, купленный в Ташкенте, НЕ подходит под СТ-1.",
    severity: "blocking",
  },
  phytosanitary: {
    code: "phytosanitary",
    labelRu: "Фитосанитарный сертификат",
    hintRu: "Без него растительный груз не выпустят, сколько бы вы ни заплатили.",
    severity: "blocking",
  },
  "eac-note": {
    code: "eac-note",
    labelRu: "Сертификат/декларация соответствия ТР ЕАЭС — «могут спросить»",
    hintRu:
      "Это не юридическое заключение, а честная вероятность: на посуду и технику соответствие спрашивают часто.",
    severity: "warning",
  },
  "marking-tanba": {
    code: "marking-tanba",
    labelRu: "Коды маркировки «Танба» на каждую пару обуви",
    hintRu:
      "Маркировка обуви действует: импорт без кодов запрещён. Импортёров предупреждали в июне 2026.",
    severity: "blocking",
  },
  "pharma-license": {
    code: "pharma-license",
    labelRu: "Фармацевтическая лицензия и серия",
    hintRu: "Фарма вне объёма MVP. Нужен лицензиат — этот расчёт не заменяет его.",
    severity: "blocking",
  },
  "snt-note": {
    code: "snt-note",
    labelRu: "СНТ (накладная) до пересечения границы — только для ЕАЭС-происхождения",
    hintRu: "Для товара из ЕАЭС. В наших трёх коридорах не требуется.",
    severity: "info",
  },
  "dap-place": {
    code: "dap-place",
    labelRu: "Место поставки по DAP записано в договоре",
    hintRu:
      "«DAP Алматы» означает: ваш склад в Шымкенте — за ваш счёт. Зафиксируйте место письменно.",
    severity: "warning",
  },
  "queue-slot": {
    code: "queue-slot",
    labelRu: "Слот электронной очереди на выбранный пост",
    hintRu: "E-navbat на Ялламе с марта 2026. Занимайте слот до выезда.",
    severity: "warning",
  },
};

export function computePreflight(shipment: Shipment): PreflightResult {
  const row = getCatalogRow(shipment.catalogRowId);
  const items: PreflightItem[] = [];

  for (const doc of row.docs) {
    const def = DOC_DEFS[doc];
    if (def) items.push({ ...def, sourceCatalogDoc: doc });
  }

  // Инкотерм-специфичные позиции
  if (shipment.incoterm === "DAP") {
    items.push({ ...DOC_DEFS["dap-place"], sourceCatalogDoc: "incoterm" });
  }
  // UZ-пост: слот очереди
  if (shipment.origin === "UZ") {
    items.push({ ...DOC_DEFS["queue-slot"], sourceCatalogDoc: "corridor" });
  }
  // Сертификат происхождения: строгое следствие состояния доказательства.
  // «Есть в префлайте» — это В РУКАХ И ПРОВЕРЕН; «обещан» остаётся блокирующим,
  // потому что полка посчитана по резервному тарифу — это и есть цена вопроса.
  if (row.duty.kind === "zero-with-origin" && shipment.origin === "UZ" && shipment.originCertState !== "verified") {
    const idx = items.findIndex((i) => i.code === "origin-cert");
    if (idx >= 0) {
      if (shipment.originCertState === "promised") {
        items[idx] = {
          ...items[idx],
          severity: "blocking",
          hintRu:
            "Сертификат ОБЕЩАН, но не получен: полка уже посчитана по резервному тарифу 5%. В руках проверенный СТ-1 до выезда снимет пошлину — это цена этого документа.",
        };
      } else {
        items[idx] = {
          ...items[idx],
          severity: "blocking",
          hintRu:
            "НЕТ СЕРТИФИКАТА — пошлина может стать ненулевой. Мы уже пересчитали полку по резервному тарифу. Получите СТ-1 до выезда.",
        };
      }
    }
  } else if (row.duty.kind === "zero-with-origin" && shipment.origin === "UZ" && shipment.originCertState === "verified") {
    const idx = items.findIndex((i) => i.code === "origin-cert");
    if (idx >= 0) {
      items[idx] = {
        ...items[idx],
        severity: "info",
        hintRu:
          "СТ-1 получен и проверен — пошлина 0%. Статус самого правила ЗСТ СНГ — не проверено по первоисточнику, брокер подтверждает.",
      };
    }
  }

  const blockingCount = items.filter((i) => i.severity === "blocking").length;
  return { items, blockingCount };
}

export { DOC_DEFS };

import { NextResponse } from "next/server";

/**
 * GET /api — индекс API, только для чтения. Никаких «Hello, world»
 * из шаблона: жюри, открывшее /api, должно увидеть честную карту.
 * Публичного списка обещаний НЕТ намеренно — он раскрывал бы чужие
 * коммерческие данные. Доступ к обещанию — только по ссылке с ID.
 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    name: "JOLDA API",
    note: "Информационная оценка, не юридическая и не таможенная консультация.",
    endpoints: [
      {
        method: "GET",
        path: "/api/promises/{publicId}",
        auth: "ссылка с ID",
        description:
          "Клиентское лицо замороженного обещания — белый список полей, без себестоимости, маржи и курсов.",
      },
      {
        method: "POST",
        path: "/api/promises",
        description:
          "Сохранить обещание. Строгая zod-схема, запись неизменяема: правка = новая версия с parentPublicId.",
      },
      {
        method: "POST",
        path: "/api/autopsies",
        description: "Записать результат вскрытия счёта (какие флаги поднялись).",
      },
      {
        method: "GET/POST",
        path: "/api/reports",
        description: "Сообщения об очереди от людей (имя + время). DEMO, не телеметрия.",
      },
      {
        method: "POST",
        path: "/api/ai/extract|explain|jol|draft",
        description:
          "Модель читает и переписывает. Ставки, сборы и курсы считает движок — модель их задать не может.",
      },
    ],
  });
}

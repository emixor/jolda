import { NextRequest, NextResponse } from "next/server";
import { chat } from "@/ai/server";
import { collectNumbers, isNumericallyFaithful } from "@/engine/sanitize";

export const dynamic = "force-dynamic";

/**
 * POST /api/ai/draft — черновики сообщений: спорное письмо экспедитору
 * по флагам вскрытия, записка клиенту об опоздании. Цифры — только из
 * переданных флагов; числовая верность проверяется. Провал — клиент
 * использует шаблон движка (он всегда корректен).
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const kind = String(body?.kind ?? "");
    const paragraph = String(body?.paragraph ?? "").slice(0, 3000);

    if (kind === "dispute") {
      const flags = Array.isArray(body?.flags) ? body.flags : [];
      const netShiftedKzt = Number(body?.netShiftedKzt ?? 0);
      const publicId = String(body?.promise?.publicId ?? "");
      const fingerprint = String(body?.promise?.fingerprint ?? "");

      const flagTexts = flags
        .map((f: { textRu?: string }) => String(f?.textRu ?? ""))
        .filter(Boolean)
        .join("\n— ");
      // Известные числа: итоги и суммы флагов + всё, что уже стоит в шаблоне
      // и текстах флагов, — модель может цитировать переданное, но не выдумывать.
      const knownNumbers = [
        netShiftedKzt,
        ...flags.map((f: { amountKzt?: number }) => Number(f?.amountKzt ?? 0)),
        ...collectNumbers(paragraph),
        ...collectNumbers(flagTexts),
      ].filter((n) => Number.isFinite(n));

      const raw = await chat(
        [
          {
            role: "system",
            content:
              "Ты переписываешь абзац для разговора с экспедитором. По-русски, вежливо-твёрдо, 3–5 предложений. " +
              "НЕ МЕНЯЙ НИ ОДНОЙ ЦИФРЫ и не добавляй новых. Обещание заморожено — тон «разберём по строкам», без угроз.",
          },
          {
            role: "user",
            content:
              `Обещание ${publicId} (отпечаток ${fingerprint}). Флаги:\n— ${flagTexts}\n` +
              `Итог: «вас тихо подвинули на ${netShiftedKzt} ₸».\n` +
              `Шаблон:\n${paragraph}\n\nПерепиши живее, цифры не трогай.`,
          },
        ],
        { timeoutMs: 15_000 },
      );

      if (!raw) return NextResponse.json({ ok: false, text: null }, { status: 200 });
      if (!isNumericallyFaithful(raw, knownNumbers)) {
        return NextResponse.json({ ok: false, text: null }, { status: 200 });
      }
      return NextResponse.json({ ok: true, text: raw });
    }

    if (kind === "delay") {
      const goodsName = String(body?.goodsName ?? "товар").slice(0, 80);
      const newDate = String(body?.newDate ?? "").slice(0, 60);
      const reason = String(body?.reason ?? "очередь на границе длиннее планируемой").slice(0, 200);
      const raw = await chat(
        [
          {
            role: "system",
            content:
              "Ты пишешь короткое честное сообщение клиента́ об опоздании доставки от казахстанского торговца. " +
              "По-русски, 3–4 предложения, без восклицаний, без оправданий: факт, новая дата, что получит клиент. " +
              "Никаких цифр, кроме переданной даты.",
          },
          {
            role: "user",
            content:
              `Товар: ${goodsName}. Причина: ${reason}. Новая дата: ${newDate}. ` +
              "Шаблон: «Здравствуйте! По винограду новости: очередь на границе длиннее планируемой, машина стоит. " +
              "Пока ставлю новую дату: {дата}. Если не успеем — скажу честно, деньги верну. Простите за сдвиг.» Напиши живее.",
          },
        ],
        { timeoutMs: 12_000 },
      );
      if (!raw) return NextResponse.json({ ok: false, text: null }, { status: 200 });
      // Числовая верность и здесь: единственные разрешённые числа —
      // числа из самой даты (например, «17» из «17 ноября») и ноль.
      const dateNumbers = (newDate.match(/\d+/g) ?? []).map(Number);
      if (!isNumericallyFaithful(raw, [0, ...dateNumbers, ...dateNumbers.map((n) => n * 10)])) {
        return NextResponse.json({ ok: false, text: null }, { status: 200 });
      }
      return NextResponse.json({ ok: true, text: raw });
    }

    return NextResponse.json({ ok: false, text: null }, { status: 400 });
  } catch {
    return NextResponse.json({ ok: false, text: null }, { status: 200 });
  }
}

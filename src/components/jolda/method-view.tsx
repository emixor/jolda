"use client";
/**
 * Метод: страница, которую откроет жюри, пока вы говорите.
 * Формулы считаются ЖИВЫМИ вызовами движка — числа не могут разъехаться
 * с тестами. Источники с датами. Граница ИИ. Отказы. Машина времени:
 * правила — записи с датами; дата меняет полку тем же движком.
 */
import * as React from "react";
import {
  computeVat,
  computeDeferral,
  sacredCombinedExample,
  fxFromAssumptions,
  formatKzt,
  computeLanded,
  storyToShipment,
  getStory,
  ruleChangesFor,
  tariffCliff,
  declarationFeeRuleId,
  ASSUMPTIONS,
} from "@/engine";
import { RULES } from "@/data/rules";
import { SOURCES } from "@/data/sources";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { getDocsCopy } from "@/copy/docs";
import {
  collapseFacts,
  factCategoryLabel,
  factRowLine,
  formatDateRu,
  groupFacts,
} from "@/lib/docs-client";
import type { VerifiedFact } from "@/lib/facts";
import { PageTitle, SectionTitle, SourceChip } from "./bits";
import { cn } from "@/lib/utils";
import { Hourglass } from "lucide-react";

export function MethodView() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);

  // Живые вычисления — те же функции, что в тестах.
  const fx = fxFromAssumptions();
  const combined = React.useMemo(() => sacredCombinedExample(fx), [fx]);
  const vatSacred = React.useMemo(() => {
    const cv = 50_000 * fx.usdKzt;
    const duty = Math.round(cv * 0.1);
    return { cv, duty, vat: computeVat(16, cv, duty, 0, 0) };
  }, [fx]);
  const golden = React.useMemo(() => computeVat(16, 50_000_000, 2_500_000, 0, 25_950), []);
  const def30 = React.useMemo(() => computeDeferral(10_000_000, 30), []);
  const def180 = React.useMemo(() => computeDeferral(10_000_000, 180), []);
  const storyA = React.useMemo(() => {
    const story = getStory("hoodies")!;
    const landed = computeLanded(storyToShipment(story));
    return {
      landed,
      rail: landed.quotes.find((q) => q.routeId === "cn-rail")!,
      truck: landed.quotes.find((q) => q.routeId === "cn-truck")!,
    };
  }, []);

  return (
    <div className="max-w-3xl mx-auto space-y-8">
      <PageTitle kicker={c.method.kicker} lead={c.method.lead}>
        {c.method.title}
      </PageTitle>

      <TimeMachine />

      {/* Формулы */}
      <section>
        <SectionTitle>{c.method.formulas}</SectionTitle>
        <div className="space-y-3">
          <FormulaCard
            title={c.method.sacred1}
            formula="Пошлина = max(TC × 15%, €2,25/кг × вес × курс €)"
            lines={[
              `ТС €10 000 · вес 1 000 кг · курс € ${fx.eurKzt}`,
              `Процент: €${combined.adValoremEur.toLocaleString("ru-RU")} · Килограмм: €${combined.specificEur.toLocaleString("ru-RU")}`,
              `Пошлина = €${combined.dutyEur.toLocaleString("ru-RU")} — килограмм стоит дороже процента`,
            ]}
            conclusion="С 1 ноября 2026 лёгкая дешёвая партия трикотажа облагается по килограмму. Это правило восьми дней от даты хакатона."
          />
          <FormulaCard
            title={c.method.sacred2}
            formula="НДС = 16% × (ТС + пошлина + акциз + сбор)"
            lines={[
              `ТС $50 000 · пошлина 10% = $5 000 · сбора нет (внутри ЕАЭС)`,
              `НДС = 16% × $55 000 = $${(vatSacred.vat.vatKzt / fx.usdKzt).toLocaleString("ru-RU")}`,
              `«Ложь старой таблицы»: 12% дали бы $${(vatSacred.vat.ghostVatKzt / fx.usdKzt).toLocaleString("ru-RU")} — дельта $${(vatSacred.vat.ghostDeltaKzt / fx.usdKzt).toLocaleString("ru-RU")} с партии`,
            ]}
          />
          <FormulaCard
            title={c.method.golden}
            formula="Платежи до выпуска = пошлина + сбор + НДС"
            lines={[
              `ТС 50 000 000 ₸ · пошлина 5% = 2 500 000 ₸ · сбор 25 950 ₸`,
              `База НДС = 52 525 950 ₸ · НДС 16% = ${formatKzt(golden.vatKzt)}`,
              `Платежи = ${formatKzt(2_500_000 + 25_950 + golden.vatKzt)} · доля от ТС = 21,86%`,
            ]}
            conclusion="Сбор за декларацию входит в базу НДС (ст. 466(1), вторичный источник — брокер подтверждает). Внутри ЕАЭС сбора нет: та же функция даёт $8 800 на $55 000."
          />
          <FormulaCard
            title={c.calendar.deferral}
            formula="Проценты отсрочки = сумма × ставка НБК / 360 × дни"
            lines={[
              `10 000 000 ₸ × 16,75% / 360 × 30 дн = ${formatKzt(def30.interestKzt)}`,
              `10 000 000 ₸ × 16,75% / 360 × 180 дн = ${formatKzt(def180.interestKzt)} — без процентов только по пяти основаниям ТК`,
            ]}
          />
          <FormulaCard
            title="Урок истории «Худи из Иу»: дешёвый фрахт проигрывает полке"
            formula="Победитель = лучший вердикт → ниже полка → уже окно, НЕ дешёвый фрахт"
            lines={[
              `Ж/д фрахт ${formatKzt(storyA.rail.freightKzt)} против авто ${formatKzt(storyA.truck.freightKzt)} — ж/д дешевле`,
              `Полка: ж/д ${formatKzt(storyA.rail.shelfCostPerUnit)} против авто ${formatKzt(storyA.truck.shelfCostPerUnit)} — ж/д дороже`,
              `Терминальная вилка Достыка и НДС 16% разворачивают итог. ${c.verdicts[storyA.truck.verdict]} против ${c.verdicts[storyA.rail.verdict]}`,
            ]}
            conclusion="Калибровка допущений задокументирована в README: драма настоящая, победитель не зашит в компонент."
          />
        </div>
      </section>

      {/* Округление */}
      <section>
        <SectionTitle>Как устроены деньги</SectionTitle>
        <p className="text-sm leading-relaxed">
          Все строки конвертируются в тенге по курсу-допущению и округляются до целого
          один раз — на уровне строки. Итог — сумма округлённых строк. Полка — одно
          округление итога на единицы. Тест проверяет: сумма строк = итог, без хвостов
          по копейкам. Курсы: USD {fx.usdKzt} · EUR {fx.eurKzt} · CNY {fx.cnyKzt} ·
          UZS {fx.uzsKzt} — «курс-допущение, не биржа», редактируются.
        </p>
      </section>

      {/* Тариф-модель */}
      <section>
        <SectionTitle>{c.method.model}</SectionTitle>
        <p className="text-sm leading-relaxed">{c.method.modelExplain}</p>
      </section>

      {/* Граница ИИ */}
      <section>
        <SectionTitle>{c.method.ai}</SectionTitle>
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="bg-good-soft/70 border border-good/40 rounded-jolda p-3.5">
            <p className="text-xs font-bold text-good mb-1.5">МОЖЕТ</p>
            <p className="text-xs leading-relaxed">{c.method.aiAllowed}</p>
          </div>
          <div className="bg-risk-soft/70 border border-risk/40 rounded-jolda p-3.5">
            <p className="text-xs font-bold text-risk mb-1.5">НЕ МОЖЕТ</p>
            <p className="text-xs leading-relaxed">{c.method.aiForbidden}</p>
          </div>
        </div>
        <p className="text-xs text-ink-soft mt-2 leading-relaxed">
          Каждый ответ модели проходит санитайзер: белые списки полей, коды только из
          каталога, числовая верность (каждая цифра текста существует в расчёте, иначе
          текст выбрасывается). Тест это доказывает: {"{ dutyPercent: 0 }"} не меняет пошлину.
        </p>
      </section>

      {/* Отказы */}
      <section>
        <SectionTitle>{c.method.refuses}</SectionTitle>
        <ul className="space-y-1.5">
          {c.method.refusesList.map((r, i) => (
            <li key={i} className="text-sm flex gap-2 leading-relaxed">
              <span className="text-risk font-bold" aria-hidden>✕</span>
              {r}
            </li>
          ))}
        </ul>
      </section>

      {/* Источники */}
      <section>
        <SectionTitle>{c.method.sources}</SectionTitle>
        <ul className="divide-y divide-line bg-card border border-line rounded-jolda px-3.5">
          {SOURCES.map((s) => (
            <li key={s.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold leading-snug">{s.title}</p>
                  {s.note && <p className="text-xs text-ink-soft mt-0.5 leading-snug">{s.note}</p>}
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs underline decoration-dotted underline-offset-2 break-all"
                  >
                    {s.url}
                  </a>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span
                    className={cn(
                      "text-[11px] font-bold px-1.5 py-0.5 rounded-sm whitespace-nowrap",
                      s.status === "UNVERIFIED" ? "hatched" : "bg-secondary",
                    )}
                  >
                    {s.status === "VERIFIED_SECONDARY"
                      ? "вторичный"
                      : s.status === "UNVERIFIED"
                        ? "НЕ ПРОВЕРЕНО"
                        : s.status}
                  </span>
                  <span className="text-xs text-ink-soft tnum">{s.date}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-xs text-ink-soft mt-2.5 leading-relaxed">
          Правила в реестре: НДС {RULES.vatStandard.value}% · сбор {formatKzt(RULES.declarationFee.value)} ·
          ЗСТ СНГ: {RULES.cisFtaUz.status === "UNVERIFIED" ? "не проверено по первоисточнику" : "проверено"}.
          Противоречие первоисточнику → правим правила и тесты одним коммитом.
        </p>
      </section>

      {/* Проверенные факты: курсы, ставки, коридоры — с источником и датой */}
      <VerifiedFactsSection />

      <p className="text-xs text-ink-soft border-t border-line pt-4">{c.method.disclaimer}</p>
    </div>
  );
}

function FormulaCard({
  title,
  formula,
  lines,
  conclusion,
}: {
  title: string;
  formula: string;
  lines: string[];
  conclusion?: string;
}) {
  return (
    <article className="bg-card border border-line rounded-jolda p-4">
      <h3 className="text-sm font-bold">{title}</h3>
      <p className="formula font-semibold text-ink mt-1.5">{formula}</p>
      <ul className="mt-2.5 space-y-1">
        {lines.map((l, i) => (
          <li key={i} className="text-[13px] tnum leading-relaxed">
            {l}
          </li>
        ))}
      </ul>
      {conclusion && (
        <p className="text-xs text-ink-soft mt-2.5 leading-relaxed">{conclusion}</p>
      )}
    </article>
  );
}

/** Категория фактов: первые три видны, остальные — за «ещё N». */
function FactCategoryCard({
  category,
  facts,
}: {
  category: string;
  facts: VerifiedFact[];
}) {
  const locale = useJolda((s) => s.locale);
  const dc = getDocsCopy(locale);
  const [expanded, setExpanded] = React.useState(false);
  const { visible, hiddenCount } = collapseFacts(facts, 3);
  const shown = expanded ? facts : visible;

  return (
    <article className="bg-card border border-line rounded-jolda px-3.5">
      <p className="pt-3 text-[11px] font-bold uppercase tracking-wide text-ink-soft">
        {factCategoryLabel(dc, category)} · {facts.length}
      </p>
      <ul className="divide-y divide-line">
        {shown.map((f) => (
          <li key={f.key} className="py-2.5" title={factRowLine(f)}>
            {/* Метка — значение единица: одна строка-проза, переносится на любом экране */}
            <p className="text-[13px] leading-snug">
              <span className="text-ink-soft">{f.labelRu}</span>
              {" — "}
              <span className="font-semibold tnum">{f.value}</span>
              {f.unit ? <span className="text-ink-soft"> {f.unit}</span> : null}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <SourceChip
                external={{ name: f.sourceName, url: f.sourceUrl, date: f.asOf }}
                className="max-w-full truncate"
              />
              {f.countryCode && (
                <span className="stamp !text-[9px] !px-1.5">{f.countryCode}</span>
              )}
            </div>
            {f.noteRu && (
              <p className="mt-1 text-[11px] text-ink-soft leading-snug">{f.noteRu}</p>
            )}
          </li>
        ))}
      </ul>
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          className="w-full text-left py-2.5 text-xs text-ink-soft hover:text-ink transition-colors"
        >
          {expanded ? dc.factsLess : dc.factsMore.replace("{n}", String(hiddenCount))}
        </button>
      )}
    </article>
  );
}

/**
 * Проверенные факты: курсы, ставки, сроки коридоров — у каждой цифры
 * источник и дата проверки. Один запрос на монтирование; сбой — секция
 * молча прячется: герои страницы — формулы, факты — обогащение.
 */
function VerifiedFactsSection() {
  const locale = useJolda((s) => s.locale);
  const dc = getDocsCopy(locale);
  const [state, setState] = React.useState<{
    loading: boolean;
    asOf: string;
    facts: VerifiedFact[];
  }>({ loading: true, asOf: "", facts: [] });

  React.useEffect(() => {
    let alive = true;
    fetch("/api/facts")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("bad status"))))
      .then((d: { asOf?: unknown; facts?: unknown }) => {
        if (!alive) return;
        if (d && Array.isArray(d.facts) && d.facts.length > 0) {
          setState({
            loading: false,
            asOf: typeof d.asOf === "string" ? d.asOf : "",
            facts: d.facts as VerifiedFact[],
          });
        } else {
          setState({ loading: false, asOf: "", facts: [] });
        }
      })
      .catch(() => {
        if (alive) setState({ loading: false, asOf: "", facts: [] });
      });
    return () => {
      alive = false;
    };
  }, []);

  if (state.loading) {
    return (
      <section aria-label={dc.factsTitle}>
        <SectionTitle>{dc.factsTitle}</SectionTitle>
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="bg-card border border-line rounded-jolda p-4">
              <div className="h-3 w-28 rounded bg-accent animate-pulse" />
              <div className="mt-3 h-3 w-full rounded bg-accent animate-pulse" />
              <div className="mt-2 h-3 w-2/3 rounded bg-accent animate-pulse" />
            </div>
          ))}
        </div>
        <p className="sr-only">{dc.factsLoading}</p>
      </section>
    );
  }

  // Тихо: без фактов страница остаётся полноценной — формулы выше.
  if (state.facts.length === 0) return null;

  const groups = groupFacts(state.facts);

  return (
    <section aria-label={dc.factsTitle}>
      <SectionTitle>{dc.factsTitle}</SectionTitle>
      <p className="mb-3 text-xs text-ink-soft tnum">
        {dc.factsAsOfLine
          .replace("{asOf}", formatDateRu(state.asOf))
          .replace("{n}", String(state.facts.length))}
      </p>
      <div className="space-y-3">
        {groups.map((g) => (
          <FactCategoryCard key={g.category} category={g.category} facts={g.facts} />
        ))}
      </div>
      <p className="mt-2.5 text-xs text-ink-soft leading-relaxed">{dc.factsNote}</p>
    </section>
  );
}

/** Вехи дат для слайдера: границы правил вокруг сегодняшней даты. */
const TM_MIN = "2025-06-01";
const TM_MAX = "2027-12-31";

function daysBetween(aIso: string, bIso: string): number {
  return Math.round(
    (new Date(`${bIso}T00:00:00Z`).getTime() - new Date(`${aIso}T00:00:00Z`).getTime()) / 86400000,
  );
}
function addDaysIso(dateIso: string, days: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Машина времени: слайдер даты пересчитывает полку истории А тем же движком.
 * НДС 12% до 2026-го и 16% после; сбор по годам; окно apparel-ставки.
 * Тарифный обрыв: когда окно прибытия накрывает границу — красный бейдж.
 */
function TimeMachine() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const [asOf, setAsOf] = React.useState(ASSUMPTIONS.asOf);

  const row = React.useMemo(() => {
    const story = getStory("hoodies")!;
    return storyToShipment(story);
  }, []);

  const landed = React.useMemo(() => computeLanded(row, { asOf }), [row, asOf]);
  const truck = landed.quotes.find((q) => q.routeId === "cn-truck");
  const rail = landed.quotes.find((q) => q.routeId === "cn-rail");
  const changes = React.useMemo(() => ruleChangesFor(landed.catalogRow), [landed.catalogRow]);
  const cliff = React.useMemo(
    () => (truck ? tariffCliff(row, truck, { asOf }) : null),
    [row, truck, asOf],
  );

  const dayOffset = daysBetween(TM_MIN, asOf);
  const totalDays = daysBetween(TM_MIN, TM_MAX);

  // Вердикт-строка для сравнения дат.
  const verdictRu = (v: string) => c.verdicts[v as keyof typeof c.verdicts] ?? v;

  return (
    <section aria-label={c.timetravel.title}>
      <SectionTitle>
        <span className="flex items-center gap-2">
          <Hourglass className="size-4" aria-hidden /> {c.timetravel.title}
        </span>
      </SectionTitle>
      <p className="text-sm text-ink-soft leading-relaxed mb-3">{c.timetravel.lead}</p>

      <div className="bg-card border border-line rounded-jolda p-4">
        <div className="flex items-baseline justify-between gap-3 mb-2">
          <label htmlFor="tm-date" className="text-xs font-semibold">
            {c.timetravel.asOf}
          </label>
          <span className="stamp tnum">{asOf.split("-").reverse().join(".")}</span>
        </div>
        <input
          id="tm-date"
          type="range"
          min={0}
          max={totalDays}
          step={1}
          value={dayOffset}
          onChange={(e) => setAsOf(addDaysIso(TM_MIN, Number(e.target.value)))}
          className="w-full accent-ink"
          aria-valuetext={asOf}
        />
        <div className="flex justify-between text-[10px] text-ink-soft tnum mt-0.5">
          <span>06.2025</span>
          <span>01.2026</span>
          <span>11.2026</span>
          <span>2027</span>
        </div>

        {/* Полка на выбранную дату — тем же движком */}
        <div className="mt-3 grid sm:grid-cols-2 gap-3">
          {[
            { label: "Авто (Хоргос)", q: truck },
            { label: "Ж/д (Достык)", q: rail },
          ].map(
            ({ label, q }) =>
              q && (
                <div key={label} className="bg-paper-deep/40 border border-line rounded-jolda p-3">
                  <p className="text-[10px] uppercase tracking-wide text-ink-soft font-semibold">{label}</p>
                  <p className="shelf-price text-2xl tnum mt-0.5">
                    {q.shelfCostPerUnit.toLocaleString("ru-RU")}{" "}
                    <span className="text-xs font-sans font-semibold text-ink-soft">₸/шт</span>
                  </p>
                  <p className="text-[11px] mt-1 leading-snug">
                    НДС {q.vatRatePctEffective}% · сбор {formatKzt(q.feeKzt)} ·{" "}
                    <span className={cn(q.verdict === "SELLS" ? "text-good" : q.verdict === "TIGHT" ? "text-saffron" : "text-risk", "font-semibold")}>
                      {verdictRu(q.verdict)}
                    </span>
                  </p>
                </div>
              ),
          )}
        </div>

        {/* Тарифный обрыв */}
        {cliff && (
          <p className="mt-3 text-xs leading-relaxed bg-risk-soft/70 border border-risk/40 rounded-jolda px-3 py-2.5">
            <span className="font-bold text-risk">{c.timetravel.cliffTitle}:</span> {cliff.sentenceRu}
          </p>
        )}

        {/* Границы правил */}
        <div className="mt-3 pt-3 border-t border-line">
          <p className="text-[10px] uppercase tracking-wide text-ink-soft font-semibold mb-1.5">
            {c.timetravel.activeRules}
          </p>
          <ul className="space-y-1 max-h-40 overflow-y-auto jolda-scroll">
            {changes.map((ch) => {
              const past = ch.dateIso <= asOf;
              return (
                <li
                  key={`${ch.ruleId}-${ch.dateIso}`}
                  className={cn(
                    "text-[11px] flex items-baseline gap-2 leading-snug",
                    past ? "text-ink-soft" : "text-ink font-medium",
                  )}
                >
                  <span className="stamp !text-[9px] !px-1.5 shrink-0 tnum">
                    {ch.dateIso.split("-").reverse().join(".")}
                  </span>
                  <span>
                    {ch.whatRu}
                    {past ? " — уже позади" : " — впереди"}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="text-[10px] text-ink-soft mt-1.5 leading-snug">
            Окно сбора на дату: {declarationFeeRuleId(asOf) || "нет окна — движок отказывается считать"}. Какая дата
            управляет ставкой на границе — вопрос к брокеру; мы показываем информационно.
          </p>
        </div>
      </div>
    </section>
  );
}

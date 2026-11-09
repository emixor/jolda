"use client";
/**
 * Шекара: стилизованная вертикальная карта, Шымкент в центре, три
 * коридора подписанными путями. SVG, не WebGL. Клик по пути — назад
 * к расчёту. Средний коридор — один абзац, визуально вторичен.
 */
import * as React from "react";
import { CORRIDORS, ROUTES, getStory } from "@/engine";
import { useJolda } from "@/lib/store";
import { getCopy } from "@/copy";
import { PageTitle, RawSourceChip } from "./bits";
import { cn } from "@/lib/utils";

const CORRIDOR_COLORS: Record<string, string> = {
  "cn-rail": "#B42318",
  "cn-truck": "#E0A106",
  "uz-truck": "#1C6B43",
};

export function CorridorView() {
  const locale = useJolda((s) => s.locale);
  const c = getCopy(locale);
  const storyId = useJolda((s) => s.storyId);
  const loadStory = useJolda((s) => s.loadStory);
  const setView = useJolda((s) => s.setView);
  const shipment = useJolda((s) => s.shipment);

  const story = getStory(storyId ?? "");
  const activeRoutes = ROUTES.filter((r) => r.origin === shipment.origin).map((r) => r.id);
  const mc = CORRIDORS.middleCorridor;
  const m = c.corridorView.map;

  /** Клик по пути: загрузить историю И вернуться к расчёту — как обещает подпись. */
  const goToStory = (id: string) => {
    loadStory(id);
    setView("desk");
  };

  return (
    <div>
      <PageTitle kicker={c.city} lead={c.corridorView.subtitle}>
        {c.corridorView.title}
      </PageTitle>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="min-w-0">
          <div className="bg-card border border-line rounded-jolda p-3 sm:p-4">
            <svg
              viewBox="0 0 340 600"
              className="w-full max-w-md mx-auto"
              role="img"
              aria-label={`Карта коридоров: ${c.corridorView.title}`}
            >
              {/* Пути */}
              <path
                d="M170 88 L44 218 L120 300 L170 372"
                fill="none"
                stroke={CORRIDOR_COLORS["cn-rail"]}
                strokeWidth={activeRoutes.includes("cn-rail") ? 4 : 2.5}
                strokeDasharray={activeRoutes.includes("cn-rail") ? undefined : "6 5"}
                strokeLinejoin="round"
                className="corridor-path cursor-pointer"
                onClick={() => goToStory("hoodies")}
              />
              <path
                d="M170 88 L296 204 L222 300 L170 372"
                fill="none"
                stroke={CORRIDOR_COLORS["cn-truck"]}
                strokeWidth={activeRoutes.includes("cn-truck") ? 4 : 2.5}
                strokeDasharray={activeRoutes.includes("cn-truck") ? undefined : "6 5"}
                strokeLinejoin="round"
                className="corridor-path cursor-pointer"
                onClick={() => goToStory("hoodies")}
              />
              <path
                d="M170 372 L170 496"
                fill="none"
                stroke={CORRIDOR_COLORS["uz-truck"]}
                strokeWidth={activeRoutes.includes("uz-truck") ? 4 : 2.5}
                strokeDasharray={activeRoutes.includes("uz-truck") ? undefined : "6 5"}
                className="corridor-path cursor-pointer"
                onClick={() => goToStory("grapes")}
              />

              {/* Города: подписи не залезают на линии и узлы — см. City */}
              <City x={170} y={88} label={m.yiwu} sub={m.china} />
              <City x={44} y={218} label={m.dostyk} sub={m.dostykSub} small />
              <City x={296} y={204} label={m.khorgos} sub={m.khorgosSub} small />
              <City x={170} y={372} label={m.shymkent} sub={m.here} center />
              <City x={170} y={496} label={m.tashkent} sub={m.uzbekistan} below />

              {/* Посты-точки */}
              <Post x={120} y={300} label={m.konysbayeva} />
              <Post x={222} y={300} label={m.kaplanbek} />

              {/* Легенда-подписи коридоров */}
              <text x={52} y={130} className="fill-[#B42318]" fontSize="10.5" fontWeight="600">
                {m.rail}
              </text>
              <text x={222} y={128} className="fill-[#8a6a05]" fontSize="10.5" fontWeight="600">
                {m.truck}
              </text>
              <text x={182} y={450} className="fill-[#1C6B43]" fontSize="10.5" fontWeight="600">
                {m.uz}
              </text>
            </svg>
          </div>

          {/* Средний коридор — один абзац */}
          <div className="mt-4 bg-paper-deep/50 border border-line rounded-jolda p-4">
            <p className="text-sm font-semibold mb-1.5">{c.corridorView.middleTitle}</p>
            <p className="text-[13px] text-ink-soft leading-relaxed">
              Грузы ТМТМ: {mc.freightMt2024} млн т (2024) → {mc.freightMt2025} млн т (2025);
              контейнеры {mc.teu2024.toLocaleString("ru-RU")} → {mc.teu2025.toLocaleString("ru-RU")} TEU;
              январь–август 2026 ≈ {mc.teuJanAug2026.toLocaleString("ru-RU")} TEU (+{mc.teuYoyPct}%).
              Транзит: с ~{mc.transitDaysBefore} суток к {mc.transitDaysNow}. {mc.presidentQuote}{" "}
              <RawSourceChip sourceId="middle-corridor-stats" />
            </p>
          </div>
        </div>

        {/* Посты подробнее */}
        <div className="min-w-0">
          <h2 className="text-[17px] sm:text-lg font-bold tracking-tight mb-3">
            {c.corridorView.posts}
          </h2>
          <div className="space-y-2.5">
            {CORRIDORS.posts.map((post) => (
              <article key={post.id} className="bg-card border border-line rounded-jolda p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[15px] font-bold">{post.name}</h3>
                  <span
                    className={cn(
                      "text-[11px] font-semibold px-1.5 py-0.5 rounded-sm uppercase tracking-wide",
                      post.strain === "high" && "bg-risk-soft text-risk",
                      post.strain === "moderate" && "bg-saffron-soft text-[#8a6a05]",
                      post.strain === "closed" && "hatched",
                    )}
                  >
                    {post.strain === "high"
                      ? c.weather.strain.high
                      : post.strain === "moderate"
                        ? c.weather.strain.moderate
                        : c.weather.strain.closed}
                  </span>
                </div>
                <p className="text-[13px] mt-1.5 leading-relaxed">{post.summary}</p>
                {post.queueHoursRange && (
                  <p className="text-[13px] mt-1.5 tnum font-semibold">
                    {c.weather.queue}: {post.queueHoursRange[0]}–{post.queueHoursRange[1]} {c.weather.hours}
                  </p>
                )}
                {post.spreadUsd && (
                  <p className="text-[13px] mt-1.5 tnum font-semibold">
                    {c.weather.terminalSpread}: ${post.spreadUsd[0]}–${post.spreadUsd[1]}
                  </p>
                )}
                {post.facts.length > 0 && (
                  <ul className="mt-2.5 space-y-1.5">
                    {post.facts.map((f, i) => (
                      <li key={i} className="text-[13px] text-ink-soft flex gap-2 leading-snug">
                        <span aria-hidden>·</span>
                        {f}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {post.sourceIds.map((sid) => (
                    <RawSourceChip key={sid} sourceId={sid} />
                  ))}
                  <span className="text-xs text-ink-soft ml-auto">
                    {c.corridorView.confidenceLabel}:{" "}
                    {post.confidence === "medium"
                      ? c.weather.confidence.medium
                      : c.weather.confidence.model}
                  </span>
                </div>
              </article>
            ))}
          </div>
          {story && (
            <p className="mt-3 text-[13px] text-ink-soft leading-snug">
              {c.corridorView.currentStory}: {story.chip}. {c.corridorView.clickHint}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Город на карте. Геометрия подписей выверена против линий коридоров:
 *  - обычные города: имя + уточнение СТЕКОМ НАД узлом (имя выше, саб — ближе
 *    к кругу), коридорные линии в эту зону не заходят;
 *  - центральный город (Шымкент): линии сходятся к нему сверху с двух
 *    сторон, поэтому подписи — СПРАВА от узла;
 *  - нижний город (Ташкент): линия приходит строго сверху, подписи — ПОД
 *    узлом.
 * Саб-подписи несут бумажный ореол (paint-order stroke) — как в транспортных
 * схемах: если линия и проходит под текстом, она честно прерывается, а не
 * печатается сквозь буквы.
 */
function City({
  x,
  y,
  label,
  sub,
  center,
  small,
  below,
}: {
  x: number;
  y: number;
  label: string;
  sub: string;
  center?: boolean;
  small?: boolean;
  below?: boolean;
}) {
  const r = center ? 9 : small ? 4.5 : 6;
  const halo = {
    stroke: "var(--card)",
    strokeWidth: 7,
    paintOrder: "stroke",
    strokeLinejoin: "round",
  } as const;
  if (center) {
    return (
      <g>
        <circle cx={x} cy={y} r={r} fill="#161814" stroke="#161814" strokeWidth={0} />
        <text
          x={x + r + 9}
          y={y + 2}
          fontSize="13"
          fontWeight={800}
          fill="#161814"
        >
          {label}
        </text>
        <text x={x + r + 9} y={y + 14} fontSize="9" fill="#6b675a" {...halo}>
          {sub}
        </text>
      </g>
    );
  }
  if (below) {
    return (
      <g>
        <circle cx={x} cy={y} r={r} fill="#F3EFE4" stroke="#161814" strokeWidth={2} />
        <text
          x={x}
          y={y + r + 13}
          textAnchor="middle"
          fontSize={11}
          fontWeight={600}
          fill="#161814"
        >
          {label}
        </text>
        <text
          x={x}
          y={y + r + 32}
          textAnchor="middle"
          fontSize="9"
          fill="#6b675a"
          {...halo}
        >
          {sub}
        </text>
      </g>
    );
  }
  return (
    <g>
      <circle
        cx={x}
        cy={y}
        r={r}
        fill="#F3EFE4"
        stroke="#161814"
        strokeWidth={small ? 1.5 : 2}
      />
      <text
        x={x}
        y={y - r - 23}
        textAnchor="middle"
        fontSize={small ? 10.5 : 11}
        fontWeight={600}
        fill="#161814"
      >
        {label}
      </text>
      <text x={x} y={y - r - 4} textAnchor="middle" fontSize="9" fill="#6b675a" {...halo}>
        {sub}
      </text>
    </g>
  );
}

function Post({ x, y, label }: { x: number; y: number; label: string }) {
  return (
    <g>
      <rect x={x - 4} y={y - 4} width={8} height={8} fill="#E0A106" stroke="#8a6a05" strokeWidth={1} />
      <text
        x={x}
        y={y + 16}
        textAnchor="middle"
        fontSize="9"
        fill="#6b675a"
        stroke="var(--card)"
        strokeWidth={7}
        paintOrder="stroke"
        strokeLinejoin="round"
      >
        {label}
      </text>
    </g>
  );
}

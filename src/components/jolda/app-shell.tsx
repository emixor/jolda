"use client";
/**
 * Каркас: шапка с вордмарком и навигацией (одна страница, вклады внутри),
 * липкий подвал, ящик Жола. ?promise=ID открывает расшаренное обещание
 * (клиентское лицо с сервера — белый список полей, без её экономики).
 * ?story= применяем ПОСЛЕ первого рендера — SSR и клиент совпадают.
 */
import * as React from "react";
import { useJolda, type ViewId } from "@/lib/store";
import { getCopy, LOCALES } from "@/copy";
import { ASSUMPTIONS, formatValidUntil, getStory } from "@/engine";
import type { PromiseClientView } from "@/engine/types";
import { DeskView } from "./desk-view";
import { CorridorView } from "./corridor-view";
import { AutopsyView } from "./autopsy-view";
import { MethodView } from "./method-view";
import { ArchiveView } from "./archive-view";
import { PoolView } from "./pool-view";
import { PassportView } from "./passport-view";
import { JolDrawer } from "./jol-drawer";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const NAV: Array<{ id: ViewId; key: keyof ReturnType<typeof getCopy>["nav"] }> = [
  { id: "desk", key: "desk" },
  { id: "corridor", key: "corridor" },
  { id: "autopsy", key: "autopsy" },
  { id: "method", key: "method" },
  { id: "archive", key: "archive" },
  { id: "pool", key: "pool" },
  { id: "passport", key: "passport" },
];

export function AppShell() {
  const locale = useJolda((s) => s.locale);
  const setLocale = useJolda((s) => s.setLocale);
  const view = useJolda((s) => s.view);
  const setView = useJolda((s) => s.setView);
  const c = getCopy(locale);

  const [shared, setShared] = React.useState<{ view: PromiseClientView; text: string } | null>(null);
  const [sharedOpen, setSharedOpen] = React.useState(false);

  // Правый фейд навигации: подсказка, что вкладки скроллятся (мобайл).
  const navRef = React.useRef<HTMLElement | null>(null);
  const [navFade, setNavFade] = React.useState(false);
  const updateNavFade = React.useCallback(() => {
    const el = navRef.current;
    if (!el) return;
    setNavFade(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
  }, []);
  React.useEffect(() => {
    updateNavFade();
    window.addEventListener("resize", updateNavFade);
    return () => window.removeEventListener("resize", updateNavFade);
  }, [updateNavFade]);

  // ?promise=ID — расшаренное обещание (клиентское лицо, только чтение)
  React.useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const pid = sp.get("promise");
    if (pid) {
      fetch(`/api/promises/${pid}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("not found"))))
        .then((d) => {
          if (d.promise && d.text) {
            setShared({ view: d.promise as PromiseClientView, text: String(d.text) });
            setSharedOpen(true);
          }
        })
        .catch(() => {
          /* тихо: демо живёт без сети */
        });
      return;
    }
    // ?story= применяем после монтирования: без рассинхрона гидратации.
    const storyId = sp.get("story");
    if (storyId) {
      const st = useJolda.getState();
      if (st.storyId !== storyId && getStory(storyId)) {
        st.loadStory(storyId);
      }
    }
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-paper text-ink">
      {/* Шапка */}
      <header className="sticky top-0 z-30 bg-paper/95 backdrop-blur border-b border-line">
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6">
          <div className="flex items-center gap-3 h-14">
            <button
              type="button"
              onClick={() => setView("desk")}
              className="wordmark text-xl leading-none tracking-tight shrink-0 hover:opacity-80 transition-opacity"
              aria-label={`${c.brand} — ${c.tagline}`}
            >
              JOLDA
              <span className="text-saffron" aria-hidden>.</span>
            </button>
            <span className="hidden md:inline text-xs text-ink-soft border border-line rounded-full px-2.5 py-1 shrink-0">
              {c.city}
            </span>
            <span className="hidden lg:inline text-xs text-ink-soft truncate min-w-0">
              {c.tagline}
            </span>

            <div className="relative ml-auto min-w-0 flex items-center">
              <nav
                ref={navRef}
                onScroll={updateNavFade}
                className="flex items-center gap-0.5 min-w-0 overflow-x-auto jolda-scroll -mx-1 px-1"
                aria-label={c.shell.navLabel}
              >
                {NAV.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => setView(n.id)}
                    className={cn(
                      "px-2.5 sm:px-3 h-9 rounded-md text-[13px] font-medium whitespace-nowrap transition-colors",
                      view === n.id
                        ? "bg-ink text-paper"
                        : "hover:bg-accent text-ink-soft hover:text-ink",
                    )}
                    aria-current={view === n.id ? "page" : undefined}
                  >
                    {c.nav[n.key]}
                  </button>
                ))}
                <div
                  className="flex items-center gap-0.5 ml-1.5 pl-2 border-l border-line shrink-0"
                  role="group"
                  aria-label={c.shell.langLabel}
                >
                  {LOCALES.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => setLocale(l.id)}
                      className={cn(
                        "px-1.5 h-9 rounded text-xs font-bold transition-colors",
                        locale === l.id
                          ? "text-saffron underline underline-offset-[6px] decoration-2"
                          : "text-ink-soft hover:text-ink",
                      )}
                      aria-pressed={locale === l.id}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </nav>
              {/* Подсказка скролла: вкладки продолжаются вправо */}
              <div
                aria-hidden
                className={cn(
                  "absolute inset-y-0 right-0 w-10 pointer-events-none transition-opacity duration-200",
                  "bg-[linear-gradient(to_right,transparent,var(--paper))]",
                  navFade ? "opacity-100" : "opacity-0",
                )}
              />
            </div>
          </div>
        </div>
      </header>

      {/* Контент */}
      <main className="flex-1 mx-auto w-full max-w-[1280px] px-4 sm:px-6 py-6 sm:py-8">
        {view === "desk" && <DeskView />}
        {view === "corridor" && <CorridorView />}
        {view === "autopsy" && <AutopsyView />}
        {view === "method" && <MethodView />}
        {view === "archive" && <ArchiveView />}
        {view === "pool" && <PoolView />}
        {view === "passport" && <PassportView />}
      </main>

      {/* Липкий подвал */}
      <footer className="mt-auto border-t border-line bg-paper pb-safe">
        {/* pr-[7.5rem]: контент подвала не заезжает под плавающую кнопку Жола */}
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 pt-3 pr-[7.5rem] sm:pr-[8rem] flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <p className="text-xs text-ink-soft">{c.footer.rights}</p>
          <p className="text-xs text-ink-soft tnum ml-auto">
            {c.footer.asOf} {ASSUMPTIONS.asOfLabel}
          </p>
          <span className="stamp !text-[10px]">{c.footer.demo}</span>
        </div>
      </footer>

      <JolDrawer />

      {/* Расшаренное обещание — клиентское лицо с сервера */}
      <Dialog open={sharedOpen} onOpenChange={setSharedOpen}>
        <DialogContent className="bg-card border-line rounded-jolda max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center gap-2">
              {c.shell.promiseTitle} {shared?.view.publicId ?? ""}{" "}
              <span className="stamp">{c.shell.byLink}</span>
            </DialogTitle>
            <DialogDescription className="text-xs tnum">
              {shared
                ? `${c.shell.validUntil} ${formatValidUntil(shared.view.validUntilIso)} · ${c.shell.fingerprint} ${shared.view.fingerprint}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {shared && (
            <div className="text-sm leading-relaxed whitespace-pre-line">
              {shared.text}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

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
        <div className="mx-auto max-w-6xl px-4 py-2.5 flex items-center gap-3">
          <button
            type="button"
            onClick={() => setView("desk")}
            className="wordmark text-lg leading-none tracking-tight shrink-0"
            aria-label={`${c.brand} — ${c.tagline}`}
          >
            JOLDA
            <span className="text-saffron" aria-hidden>.</span>
          </button>
          <span className="hidden sm:inline text-[11px] text-ink-soft border border-line rounded-full px-2 py-0.5 shrink-0">
            {c.city}
          </span>

          <nav
            className="ml-auto flex items-center gap-0.5 sm:gap-1 min-w-0 overflow-x-auto jolda-scroll"
            aria-label="Навигация"
          >
            {NAV.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => setView(n.id)}
                className={cn(
                  "px-2.5 h-8 rounded-md text-xs font-medium whitespace-nowrap transition-colors",
                  view === n.id ? "bg-ink text-paper" : "hover:bg-accent text-ink-soft",
                )}
                aria-current={view === n.id ? "page" : undefined}
              >
                {c.nav[n.key]}
              </button>
            ))}
            <div className="flex items-center gap-0.5 ml-1.5 pl-1.5 border-l border-line" role="group" aria-label="Язык">
              {LOCALES.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setLocale(l.id)}
                  className={cn(
                    "px-1.5 h-7 rounded text-[11px] font-bold",
                    locale === l.id ? "text-saffron underline underline-offset-4" : "text-ink-soft hover:text-ink",
                  )}
                  aria-pressed={locale === l.id}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </nav>
        </div>
      </header>

      {/* Контент */}
      <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-6">
        {view === "desk" && <DeskView />}
        {view === "corridor" && <CorridorView />}
        {view === "autopsy" && <AutopsyView />}
        {view === "method" && <MethodView />}
        {view === "archive" && <ArchiveView />}
        {view === "pool" && <PoolView />}
        {view === "passport" && <PassportView />}
      </main>

      {/* Липкий подвал */}
      <footer className="mt-auto border-t border-line bg-paper">
        <div className="mx-auto max-w-6xl px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <p className="text-[11px] text-ink-soft">{c.footer.rights}</p>
          <p className="text-[11px] text-ink-soft tnum ml-auto">
            {c.footer.asOf} {ASSUMPTIONS.asOfLabel}
          </p>
          <span className="stamp !text-[9px]">{c.footer.demo}</span>
        </div>
      </footer>

      <JolDrawer />

      {/* Расшаренное обещание — клиентское лицо с сервера */}
      <Dialog open={sharedOpen} onOpenChange={setSharedOpen}>
        <DialogContent className="bg-card border-line rounded-jolda max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              Обещание {shared?.view.publicId ?? ""} <span className="stamp">по ссылке</span>
            </DialogTitle>
            <DialogDescription className="text-[11px] tnum">
              {shared
                ? `Действительно до ${formatValidUntil(shared.view.validUntilIso)} · отпечаток ${shared.view.fingerprint}`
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

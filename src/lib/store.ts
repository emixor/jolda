"use client";
/**
 * Один стейт JOLDA: партия, история, обещания, префлайт-отметки, локаль.
 * Обещания живут в localStorage (демо-путь без сети) и дублируются на
 * сервер через API, когда он есть. URL синхронизирует историю: ?story=…
 */
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { Locale } from "@/copy";
import type { PromiseRecord, Shipment, PostId } from "@/engine";
import { STORIES, storyToShipment, getStory } from "@/engine";

export type ViewId = "desk" | "corridor" | "autopsy" | "method" | "archive";

export interface WhatIf {
  usdKzt: number | null;
  railFreightUsdPerKg: number | null;
}

interface JoldaState {
  locale: Locale;
  view: ViewId;
  storyId: string | null;
  shipment: Shipment;
  messageText: string;
  whatIf: WhatIf;
  preflightChecks: Record<string, "have" | "none" | "unknown">;
  promises: PromiseRecord[];
  lastPromisePublicId: string | null;
  jolOpen: boolean;
  expandedRouteId: string | null;

  setLocale: (l: Locale) => void;
  setView: (v: ViewId) => void;
  loadStory: (id: string) => void;
  patchShipment: (patch: Partial<Shipment>) => void;
  setMessageText: (t: string) => void;
  setWhatIf: (w: WhatIf) => void;
  resetWhatIf: () => void;
  setPreflightCheck: (code: string, state: "have" | "none" | "unknown") => void;
  freezePromise: (p: PromiseRecord) => void;
  setLastPromise: (publicId: string | null) => void;
  removePromise: (publicId: string) => void;
  toggleJol: (open?: boolean) => void;
  setExpandedRoute: (id: string | null) => void;
  setUzPost: (post: PostId) => void;
}

function initialShipment(): { storyId: string; shipment: Shipment; messageText: string } {
  const fromUrl =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("story") : null;
  const story = getStory(fromUrl ?? "") ?? STORIES.find((s) => s.default) ?? STORIES[0];
  return {
    storyId: story.id,
    shipment: storyToShipment(story),
    messageText: story.message,
  };
}

export const useJolda = create<JoldaState>()(
  persist(
    (set, get) => ({
      locale: "ru",
      view: "desk",
      storyId: null,
      shipment: STORIES[0] ? storyToShipment(STORIES[0]) : ({} as Shipment),
      messageText: STORIES[0]?.message ?? "",
      whatIf: { usdKzt: null, railFreightUsdPerKg: null },
      preflightChecks: {},
      promises: [],
      lastPromisePublicId: null,
      jolOpen: false,
      expandedRouteId: null,

      setLocale: (l) => set({ locale: l }),
      setView: (v) => set({ view: v }),
      loadStory: (id) => {
        const story = getStory(id);
        if (!story) return;
        if (typeof window !== "undefined") {
          const url = new URL(window.location.href);
          url.searchParams.set("story", story.id);
          window.history.replaceState({}, "", url);
        }
        set({
          storyId: story.id,
          shipment: storyToShipment(story),
          messageText: story.message,
          expandedRouteId: null,
          whatIf: { usdKzt: null, railFreightUsdPerKg: null },
        });
      },
      patchShipment: (patch) =>
        set((s) => ({ shipment: { ...s.shipment, ...patch } })),
      setMessageText: (t) => set({ messageText: t }),
      setWhatIf: (w) => set({ whatIf: w }),
      resetWhatIf: () => set({ whatIf: { usdKzt: null, railFreightUsdPerKg: null } }),
      setPreflightCheck: (code, state) =>
        set((s) => ({ preflightChecks: { ...s.preflightChecks, [code]: state } })),
      freezePromise: (p) =>
        set((s) => ({
          promises: [p, ...s.promises.filter((x) => x.publicId !== p.publicId)].slice(0, 60),
          lastPromisePublicId: p.publicId,
        })),
      setLastPromise: (publicId) => set({ lastPromisePublicId: publicId }),
      removePromise: (publicId) =>
        set((s) => ({
          promises: s.promises.filter((p) => p.publicId !== publicId),
          lastPromisePublicId: s.lastPromisePublicId === publicId ? null : s.lastPromisePublicId,
        })),
      toggleJol: (open) => set((s) => ({ jolOpen: open ?? !s.jolOpen })),
      setExpandedRoute: (id) => set((s) => ({ expandedRouteId: id })),
      setUzPost: (post) => set((s) => ({ shipment: { ...s.shipment, uzPostId: post } })),
    }),
    {
      name: "jolda-v1",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        locale: s.locale,
        promises: s.promises,
        preflightChecks: s.preflightChecks,
        lastPromisePublicId: s.lastPromisePublicId,
      }),
      // При первом заходе загружаем историю из URL (демо-ссылка).
      onRehydrateStorage: () => (state) => {
        if (state && typeof window !== "undefined") {
          const init = initialShipment();
          const hasPromise = new URLSearchParams(window.location.search).get("promise");
          if (!hasPromise) {
            state.storyId = init.storyId;
            state.shipment = init.shipment;
            state.messageText = init.messageText;
          }
        }
      },
    },
  ),
);

/** Хук: актуальные допущения «что-если» для движка. */
export function whatIfOverrides(w: WhatIf) {
  return {
    ...(w.usdKzt != null ? { fx: { usdKzt: w.usdKzt } } : {}),
    ...(w.railFreightUsdPerKg != null ? { railFreightUsdPerKg: w.railFreightUsdPerKg } : {}),
  };
}

"use client";
/**
 * Один стейт JOLDA: партия, история, обещания, префлайт-отметки, локаль.
 * Обещания живут в localStorage (демо-путь без сети) и дублируются на
 * сервер через API, когда он есть. URL синхронизирует историю: ?story=…
 *
 * Гидратация: ?story= читается ПОСЛЕ первого рендера (эффект в AppShell),
 * чтобы SSR и первый кадр клиента совпадали — без красного экрана в dev.
 */
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { Locale } from "@/copy";
import type { PromiseRecord, Shipment, PostId } from "@/engine";
import { STORIES, storyToShipment, getStory } from "@/engine";

export type ViewId = "desk" | "corridor" | "autopsy" | "method" | "archive" | "pool" | "passport";

export interface WhatIf {
  usdKzt: number | null;
  railFreightUsdPerKg: number | null;
  /** Брокер, ₸ (null = допущение из ASSUMPTIONS). */
  brokerFeeKzt: number | null;
  /** Верхняя граница очереди на UZ-посту, ч (null = сводка поста). */
  queueHoursHigh: number | null;
  /** Терминал Достыка, USD на партию (null = верх вилки лотереи). */
  railTerminalUsd: number | null;
}

const EMPTY_WHAT_IF: WhatIf = {
  usdKzt: null,
  railFreightUsdPerKg: null,
  brokerFeeKzt: null,
  queueHoursHigh: null,
  railTerminalUsd: null,
};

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
      whatIf: EMPTY_WHAT_IF,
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
          whatIf: EMPTY_WHAT_IF,
        });
      },
      patchShipment: (patch) =>
        set((s) => ({ shipment: { ...s.shipment, ...patch } })),
      setMessageText: (t) => set({ messageText: t }),
      setWhatIf: (w) => set({ whatIf: w }),
      resetWhatIf: () => set({ whatIf: EMPTY_WHAT_IF }),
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
      setExpandedRoute: (id) => set({ expandedRouteId: id }),
      setUzPost: (post) => set((s) => ({ shipment: { ...s.shipment, uzPostId: post } })),
    }),
    {
      name: "jolda-v2",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        locale: s.locale,
        promises: s.promises,
        preflightChecks: s.preflightChecks,
        lastPromisePublicId: s.lastPromisePublicId,
      }),
      version: 2,
    },
  ),
);

/** Хук: актуальные допущения «что-если» для движка. */
export function whatIfOverrides(w: WhatIf) {
  return {
    ...(w.usdKzt != null ? { fx: { usdKzt: w.usdKzt } } : {}),
    ...(w.railFreightUsdPerKg != null ? { railFreightUsdPerKg: w.railFreightUsdPerKg } : {}),
    ...(w.brokerFeeKzt != null ? { brokerFeeKzt: w.brokerFeeKzt } : {}),
    ...(w.queueHoursHigh != null ? { queueHoursHighOverride: w.queueHoursHigh } : {}),
    ...(w.railTerminalUsd != null ? { railTerminalUsd: w.railTerminalUsd } : {}),
  };
}

/** Есть ли ручные правки относительно фикстуры истории — для «сменить?». */
export function hasManualEdits(state: {
  storyId: string | null;
  shipment: Shipment;
  messageText: string;
  whatIf: WhatIf;
}): boolean {
  const story = getStory(state.storyId ?? "");
  if (!story) return true;
  const base = storyToShipment(story);
  const s = state.shipment;
  const differs =
    s.description !== base.description ||
    s.origin !== base.origin ||
    s.catalogRowId !== base.catalogRowId ||
    s.pieces !== base.pieces ||
    s.chargeableKg !== base.chargeableKg ||
    s.goodsValue !== base.goodsValue ||
    s.currency !== base.currency ||
    s.incoterm !== base.incoterm ||
    s.originCertState !== base.originCertState ||
    s.insuranceOn !== base.insuranceOn ||
    s.bazaarCeiling !== base.bazaarCeiling ||
    s.targetMarginPct !== base.targetMarginPct ||
    (s.uzPostId ?? null) !== (base.uzPostId ?? null);
  const whatIfTouched = Object.values(state.whatIf).some((v) => v != null);
  return differs || whatIfTouched || state.messageText !== story.message;
}

export { initialShipment };

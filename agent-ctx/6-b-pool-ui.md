# Task 6-b — «Попутчики» (LCL Pool board) — Work Record

## Scope delivered
Full UI for the "Попутчики" tab (carpool for containers): pool board, match engine wiring,
solo-vs-pooled FLIP card, largest-remainder allocation table, join/leave flow with privacy
consent dialog, offline fallback + 13 pure-engine tests. Backend (API routes, pools-server,
engine/pool.ts, pools.json seed) was pre-built and verified — NOT rebuilt, only consumed.

## Files created
- `tests/jolda/pool.test.ts` — 13 bun tests on the PURE engine (no DB):
  - allocateLargestRemainder: [1,1,1]→[334,333,333] sum exact; [2.1,1.6,0.8,0.9] over 99 997 sum exact; single member gets all; []→[]; all-zero→zeros.
  - poolCompatible matrix (produce isolation + free mixing otherwise).
  - readyDatesOverlap: in-window true / outside false / invalid strings honest false.
  - matchPool on real seed: 7KQ compatible @2026-11-11; X9T false reason mentions "класс"; M3F false @2026-11-10 reason mentions "окно".
  - soloVsPooled hoodie+7KQ: delta<0, pooledShelf 5500–5600, memberCount 4, freightShare<freightSolo, sentenceRu contains "дешевеет".
  - THE FLIP acceptance: solo rail verdict NO_SELL; pooled suggested = 6968 ≤ ceiling 7100; verdictFor → SELLS.
  - INDEPENDENT RECOMPUTE: `pooledShelfKzt === quoteFor({...ship, lastMileOverrideUsd: share/fx}, "cn-rail", fx, {freightOverrideUsd: share/fx}).shelfCostPerUnit` — exact equality (proves the delta is a direct engine recomputation).
  - Allocation-table cross-check: pooledFreightShares(demo members + her) sums = container bill exactly; her row == soloVsPooled shares (UI table and card can never disagree).
  - poolPublicView privacy: JSON has no "price"/"ceiling"/"goodsValue"; every member object has exactly keys [label, cbm, kg, cargoClass, readyDateIso, optIn].

## Files modified
- `src/components/jolda/pool-view.tsx` — full rewrite of the stub:
  - Header: `c.poolView.title` + lead + railHint + visible DEMO stamp; UZ-origin honest note (`uzNote`) when `shipment.origin === "UZ"` (board still renders, all matches "другое происхождение").
  - Ready-date control: shadcn `Input type="date"`, default **today+3 real clock** (2026-11-12 in sandbox), drives `matchPool`.
  - Board: `GET /api/pools` on mount, refetch after every mutation. Cards per pool: code stamp + city + mode (Train/Truck icons, "ж/д сборный"/"авто") + "±N дн" window; fill bar via shadcn `Progress` (saffron indicator, `X из 68 м³`); members list (`max-h-64 overflow-y-auto jolda-scroll`) with anonymous labels, her row "Вы (Айгерим)" highlighted (saffron), cbm+kg, RU class label via `c.poolView.classes`, optIn Check(green)/X(muted), ready date.
  - Match badge per pool from `matchPool(shipment, spec, readyDate)`: "Совместимо" (good) / "Не подходит: reason" (muted+risk X) + a reason line with `c.poolView.matchTitle`.
  - Solo-vs-pooled (compatible + cn-rail): engine `soloVsPooled(shipment, spec, "Айгерим")`; big tnum shelf numbers 6 657 vs 5 574 ₸/шт; savings "экономия: 1 083 ₸/шт"; **loud FLIP banner** (good-soft bg, verdict badges) "СОЛО: НЕ ПРОДАЁТСЯ → В ПУЛЕ: ПРОДАЁТСЯ" when `VERDICT_RANK` improves; "цена с маржой: 6 968 ₸ ≤ потолок 7 100 ₸"; `sentenceRu`; "к расчёту" back-to-desk button. Pooled verdict comes from a full `quoteFor` rerun with her shares as overrides (same call soloVsPooled makes internally) — engine verdict, not UI math.
  - Allocation table below: engine `pooledFreightShares([...demo members filtered by poolCompatible with her class (pseudo-shipments exactly like engine's `pseudoShipment`), her appended], routeId)`; rows label/cbm/freight share/last-mile share; footer "контейнер" totals; `c.poolView.sumExact` note.
  - Join: "Вступить в пул" → shadcn Dialog consent (sees: м³/кг/класс/окно with her concrete values; never sees: цены/потолок/контакты; каждый участник — свой декларант, код экспедитору) → POST /api/pools `{code, cbm=volumeM3 ?? chargeableKg/200 (clamped 0.1–68), kg (1–20000), cargoClass=catalog delayClass, readyDateIso, label:"Айгерим (демо)"}` → sonner toast → refetch → members show her + "Код пула для экспедитора: CODE" copyable (clipboard + execCommand fallback + toast).
  - Leave: "Выйти из пула" → POST /api/pools/members `{memberId, action:"leave"}` → toast → refetch.
  - Offline: GET fails → static `@/data/pools.json` import through `poolPublicView` (same engine face), "(локально, без сервера)" marker, read-only (no join/leave).
  - KEY DETAIL: her member row is **filtered out of the spec** fed to the engine (`specFromView` removes label "Вы (Айгерим)") because soloVsPooled/pooledFreightShares append her themselves — otherwise she'd be double-counted after joining. Verified: solo-vs-pooled numbers are identical before and after joining.
  - Design: paper/ink tokens, `bg-card border-line rounded-jolda p-4`, stamp, tnum, shelf-price, rise-in, mobile-first, lucide icons (Users, Package, Calendar, Check, X, Copy, LogIn, LogOut, Truck, Train), loading skeletons, aria-labels.
- `src/copy/index.ts` — added 5 keys to `poolView` in **all three locales** (ru defines type): `uzNote`, `daysShort`, `ceiling`, `codeCopied`, `leaveFail`. All other strings reuse existing `c.poolView.*` keys (they were already complete).

## Deviations from spec (deliberate, small)
- **sonner Toaster mounting**: layout.tsx mounts only the shadcn toaster, so sonner's Toaster is NOT global. My task explicitly says "toast from 'sonner'", so I import `{ toast } from "sonner"` AND mount `<Toaster />` from `@/components/ui/sonner` inside PoolView (the only place my toasts fire). Verified in headless browser: "Код пула скопирован — отправьте экспедитору" and "Вы вышли из пула" render. (Note: parallel task 6-a chose `@/hooks/use-toast` instead — both work; no conflicts.)
- `c.poolView.readyDate` already existed with the exact required label ("Когда партия готова к отправке") — no new key needed for it.
- The solo-vs-pooled card also renders for M3F when its window matches (default date 2026-11-12 is within M3F ±4 дн) — honest engine behavior, not special-cased; X9T (produce) is always incompatible with the hoodie.

## Privacy (hard requirement)
Join payload = cbm/kg/cargoClass/readyDateIso/label ONLY. UI never displays or sends member
prices/ceilings/contacts. Verified via curl (payload inspection) and the engine privacy test.

## Verification (commands + results)
- `bunx tsc --noEmit` → clean.
- `bun run lint` → clean.
- `bun test tests/jolda/pool.test.ts` → 13 pass / 0 fail.
- `bun test tests/jolda/` → **216 pass / 0 fail across 14 files** (189 pre-existing + 14 passport + 13 pool — whole suite green together).
- curl flow on port 3000: GET board (3/2/2 members) → POST join 7KQ {cbm 0.9, kg 180, textile, 2026-11-12} → 4 members, totalCbm 5.4, myMemberId `cmw95...` → GET shows her as "Вы (Айгерим)" → POST members leave → GET back to 3 members / 4.5 cbm. **DB left in 3-member seeded state.**
- Headless browser (agent-browser, isolated session): tab renders; default date = today+3; 7KQ card shows 6 657 НЕ ПРОДАЁТСЯ vs 5 574 ПРОДАЁТСЯ + flip banner + allocation table (Вы (Айгерим) 97 546 / 6 040; container 585 276 / 36 240); join dialog consent → join → her row appears, numbers stable, code line + leave button; copy-code toast; leave → restored; date changed to 2026-12-01 → all matches "окно готовности не совпадает", solo cards/join buttons hidden; UZ story (?story=grapes) → uzNote + "другое происхождение" everywhere; offline (network abort) → "(локально, без сервера)" read-only board; EN/KZ locales render (kz partial copy falls back to ru per existing DeepPartial pattern).
- `tail dev.log` → only 200s (pool routes + pages), no errors.

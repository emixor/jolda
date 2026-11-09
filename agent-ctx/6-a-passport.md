# Task 6-a — «Паспорт груза» (Shipment Passport) — Work Record

## Scope delivered
Tamper-evident hash-chained evidence ledger for frozen promises (JOLDA vertical, tab «Паспорт»).

## Files created
- `src/lib/passport-server.ts` — server helpers: `sha256` (node:crypto), `hmacHead` (HMAC-SHA256, secret `JOLDA_PASSPORT_SECRET ?? "jolda-demo-secret-hackathon"`), `appendEvent` (real clock `new Date()`, prisma `ledgerEvent.create`, one retry on P2002 seq race, works for ANY promisePublicId — passport is the evidence layer), `getChain` (events asc + engine `verifyChain` + headSignature only when intact & non-empty).
- `src/app/api/passport/[id]/route.ts` — GET `{ ok, events, verification, headSignature }`; 404 `{ ok:false }` when no events; public verify semantics, no auth.
- `src/app/api/passport/events/route.ts` — POST zod-validated (`promisePublicId` ≤24, 6-type enum, payload record), rate-limit-lite 30/min per IP (postHits Map, pools pattern) → 429. Returns new event + updated verification + headSignature.
- `src/app/api/passport/tamper/route.ts` — DEMO-ONLY: mutates a middle event's payload in DB directly (appends `" (правка задним числом)"`), prefers seq 2, falls back to single/middle. Returns `{ ok, tamperedSeq, demo:true }`.
- `tests/jolda/passport.test.ts` — 14 bun tests (canonicalJson×4, verifyChain×6 incl. tamper/seq-hole/prevHash-break/empty, export×2, determinism×2).

## Files modified
- `src/app/api/promises/route.ts` — after CREATE only (not idempotent repeat): appends `PROMISE_FROZEN` with CLIENT-SAFE payload `{ publicId, version, fingerprint, clientPriceKzt, arrivalLowDays, arrivalHighDays, tnved, pieces, includedRu }`; try/catch so passport failure never breaks freezing.
- `src/app/api/autopsies/route.ts` — after create: appends `AUTOPSY_DONE` `{ promisePublicId, flagCodes, netShiftedKzt, dutyGapKzt }`, same try/catch discipline.
- `src/components/jolda/passport-view.tsx` — full rewrite: header + honesty note, promise chips (auto-selects lastPromisePublicId), vertical timeline (Lock icons, seq/type/createdAt-ru-RU/truncated hash+prevHash, 2–4 pretty payload lines, `max-h-96 overflow-y-auto jolda-scroll`, broken events turn red from firstBreakSeq), verification badge (good/risk tokens, head hash + HMAC line / breakReason + firstBreakSeq), actions row (verify, export JSON via engine `passportExport` blob download, tamper DEMO with stamp badge, add-event panel: DOCS_CONFIRMED fixed payload, WEIGHT_DECLARED kg input, PHOTO_HASHED note + live `fingerprint()` hash preview, NOTE text). 404/no-events → friendly state + «add first NOTE» form. Empty promises → empty state → Desk. Fully responsive, aria-labels, semantic ol/li/dl.
- `src/copy/index.ts` — extended `passportView` in ru (full: pickHint, lengthLabel, verified/breakAt, headHash, hmacLine, tamper*, export*, add*, noEvents*, first-note form, weight/photo/note labels, kgUnit/daysUnit, toDesk, payloadLabels map) + kz/en mirrors (DeepPartial fallback to ru).

## Deviations from spec (deliberate)
- **Toast library**: spec said `toast` from "sonner" but told me to check how existing jolda components import it — grep shows ZERO sonner imports in `src/components/jolda/`; all use `import { toast } from "@/hooks/use-toast"` (the Toaster mounted in layout.tsx is the shadcn one, sonner's is NOT mounted). Used the project's `@/hooks/use-toast` so toasts actually render.
- Copy file (`src/copy/index.ts`) was edited — explicitly permitted by the context notes ("You may ADD missing keys to all three locales").

## Client-safety (economics never leak)
PROMISE_FROZEN payload contains no shelfCostPerUnit/margin/fx. Verified via curl: `assert 'shelfCostPerUnit' not in str(response)` passed. Passport API responses contain only events/verification/signature.

## Verification (all commands + results)
- `bunx tsc --noEmit` → clean.
- `bun run lint` → clean.
- `bun test tests/jolda/passport.test.ts` → 14 pass / 0 fail.
- `bun test tests/jolda/` → 216 pass / 0 fail across 14 files (189 pre-existing + my 14 + pool agent's 13 — all green together).
- curl exercise (port 3000, all cleaned up afterwards):
  - POST events NOTE/DOCS_CONFIRMED/WEIGHT_DECLARED on `J-TEST01` → seq 1–3, real-clock timestamps, HMAC head signature.
  - GET `/api/passport/J-TEST01` → intact, headHash = last hash.
  - POST tamper → `{ ok:true, tamperedSeq:2, demo:true }`; GET again → `intact:false, firstBreakSeq:2, "Хеш события 2 не сходится"`, headSignature null.
  - GET/tamper on unknown id → 404 `{ ok:false }`; bad type/shape → 400 with zod issues.
  - POST /api/promises (J-TEST99) → PROMISE_FROZEN appended once (idempotent repeat did NOT duplicate); no economics in payload.
  - POST /api/autopsies → AUTOPSY_DONE appended, chain intact (length 2).
  - 32 rapid POSTs → 429 after the 30/min limit (verified in dev.log).
- Browser (agent-browser headless): froze promise on Desk → Passport tab auto-loaded chain, ЦЕПОЧКА ЦЕЛА + head + HMAC; added NOTE via UI (first attempt hit my own rate-limit window — expected); tamper via UI → ЦЕПОЧКА СЛОМАНА, reason + «Первое сломанное событие: №2», corrupted payload shown raw, hashes red. Pre-existing `<DeskView>` hydration warning reproduced on fresh load — unrelated to passport (view is not persisted; PassportView mounts client-side only).
- `tail dev.log` → no errors (200s + expected 429s only).
- All curl/browser test rows deleted from SQLite (ledger 34, promise 2, autopsy 1 rows removed) — DB left as found.

## Notes for other agents
- `appendEvent` is importable from `@/lib/passport-server` if other verticals want evidence events (keep payloads client-safe).
- Rate-limit map in `/api/passport/events` is per-IP 30/min — browser and curl share the "local" IP in the sandbox; rapid scripted tests can trip it.
- LedgerEvent model already existed in `prisma/schema.prisma` (`@@unique([promisePublicId, seq])`) — no schema changes needed.

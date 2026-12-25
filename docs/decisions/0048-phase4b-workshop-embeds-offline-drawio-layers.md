# ADR 0048: Phase 4B — Workshop, Embeds, Layers, `.drawio`, PPTX Slides & Offline Queue

- **Status:** Accepted
- **Date:** 2026-12-25

## Decisions
1. **Migration `0011_workshop_and_embeds.sql`:**
   - `workshop_sessions` and `workshop_votes` persist live timer state and per-user vote counts (`votesPerUser` enforced server-side, broadcast via `boardEvent(sceneId, "workshop")`).
   - `embed_links` stores only `sha256(token)` (`sbe_...` shown once at creation) with optional expiration and revocation.
2. **Scoped framing in `src/proxy.ts`:** Only `/embed/*` overrides `frame-ancestors` for read-only iframe embeds; all authenticated pages remain strictly protected by `TEAMS_ENABLED` / `frame-ancestors 'none'`.
3. **Zero-dependency exporters & importers:**
   - Pure OOXML `.pptx` + STORE ZIP builder (`zip-and-slides.ts`) with RTL (`rtl="1"`) support for Arabic frames, plus landscape print route `/s/[sceneId]/slides/print`.
   - Pure `.drawio` XML parser/exporter (`drawio.ts`) rejecting `DOCTYPE`/`ENTITY` (XXE-safe).
4. **Offline IndexedDB queue (`offline-queue.ts`):** Queues failed saves while `!navigator.onLine` and auto-flushes on `online`.
5. **Layers Panel & WCAG 2.1 AA:** Adds a `Layers` tab (filter, jump, z-order shift, hide/show, lock/unlock) to the unified Excalidraw sidebar, plus `:focus-visible` ring and `prefers-reduced-motion` guard in `globals.css`.
6. **Perf calibration:** `e2e/perf.spec.ts` now captures in-page `requestAnimationFrame` zoom duration separately from Playwright click IPC.

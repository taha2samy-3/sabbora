# ADR 0047: Phase 4A — Perf fixes, Split View (`Doc | Canvas`), Templates, Bookmarks, Foldable Headings & Mention Notifications

- **Status:** Accepted
- **Date:** 2026-12-25
- **Context:** PR #10 CI Flamegraph Report identified `layoutGraph` (`23.8%` CPU self-time) and redundant empty-board zoom scene updates (`152–226 ms` under 4× CPU throttle). Phase 4A also completes the core daily Docs + Canvas ergonomics from `plan 0003` and mention notifications from `plan 0002`.

## Decisions
1. **Zero-allocation `layoutGraph`:** Replaced per-iteration `Map` / object allocations inside `apps/web/src/lib/graph-core.ts` with pre-allocated `Float64Array` position/displacement buffers and integer edge arrays.
2. **Empty-board zoom short-circuit:** `smooth-zoom.ts` skips `api.updateScene({ appState: { shouldCacheIgnoreZoom: true } })` when a board has 0 elements, keeping `BUG-9` behavior intact whenever elements exist.
3. **Migration `0010_notifications_and_bookmarks.sql`:**
   - `notifications`: in-app `@mention` notifications emitted on comment creation/reply (`mention_comment`) and newly added `/u/usr_...` links in docs (`mention_doc`). Verified with `sceneAccess` per recipient so private titles/snippets never leak to unauthorized users.
   - `bookmarks`: personal pinned `board | doc | folder | book` entries plus saved `workspace` pairs (`{ boardId, docId }`) opening directly into Split View (`/s/<boardId>?doc=<docId>`).
4. **No new npm dependencies for notifications:** Kept notifications purely Postgres-backed (in-app bell + polling); SMTP/email delivery via Mailpit or external SMTP can attach cleanly in `apps/worker` (Phase 6).
5. **Templates, Foldable Headings & Split View:**
   - Built-in Doc templates (`blank`, `adr`, `rfc`, `postmortem`, `runbook`, `chapter`) populate `properties` (`type`, `status`, `tags`).
   - Foldable H1–H3 sections in `DocPreview` (with Expand/Collapse All and auto-unfold on ToC hash navigation).
   - Docked `SplitDocPane` beside Excalidraw canvases (`?doc=`, create paired doc from template, Edit/Read live preview, save workspace pair).

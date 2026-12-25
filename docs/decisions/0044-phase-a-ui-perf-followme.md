# 0044: Phase A UIs, bitmap proxy cache (BUG-9/10), and Follow Me sync

- **Status:** Accepted
- **Date:** 2026-12-25
- **Phase:** Phase A (UI for existing backend), Phase B.2 (Follow Me), Phase C1 (Whiteboard speed)
- **Plan:** [plan 0002](../plans/0002-v1-master-roadmap.md)

## Context
- Several backend capabilities already shipped in migrations `0006`–`0008` and over MCP (checkpoints/versions, soft-delete trash, scoped API tokens, folder rules/style defaults, cross-board links, and full-text search index), but had no UI for humans.
- [ADR 0040](0040-review-fixes-token-scope-and-saves.md) noted a known search limit: `searchContentForUser` checked access on a single batch of up to 200 hits, so >200 inaccessible matches could hide accessible results.
- Large Markdown block SVGs still stuttered during zoom (`BUG-9`, ~280 ms/step), and an oversized block (`1734×3132`) once rendered gray (`BUG-10`). `connection-points.tsx` also called `getBoundingClientRect()` on every draw frame.
- Collaborative presentations needed a "Follow me" / Spotlight viewport sync that never locks viewers against their will.

## Decision

### 1. Paginated global search (`Cmd/Ctrl+K`) and backlinks
- Extract `paginateAccessible` in `apps/web/src/lib/search-index.ts`: walks keyset-paged rows (`SEARCH_PAGE = 200`, `SEARCH_MAX_SCANNED = 5_000`) checking `batchSceneAccess` and optional token scope per page until `limit` accessible hits are found or exhausted.
- Keep `scene_search_index` schema unchanged; query `comments` separately when searching `"all"` or `"comment"`.
- Expose `GET /api/search` (Arabic + English, kind filters, recent accessible boards on empty query) and `GET /api/scenes/[sceneId]/links` (both incoming `backlinks` and outgoing links).
- Mount `CommandSearch` (`Cmd+K` / `Ctrl+K`) in `app-header.tsx` and the board top bar (`Ctrl+F` stays Excalidraw's local element search).
- Mount `BacklinksPanel` inside Excalidraw's built-in Search tab via the same `MutationObserver` slot-portal pattern used by `LibrarySearch` (no extra sidebar tab).

### 2. UIs reusing existing backend operations (zero new migrations)
- **Version History:** REST endpoints under `/api/scenes/[sceneId]/versions` reusing `createCheckpointOp`, `listVersionsOp`, and `restoreVersionOp` (auto-creating a safety backup checkpoint before restore), plus a pure `diffElements` preview helper and a `History` tab in the sidebar.
- **Trash:** `/spaces/[spaceId]?view=trash` + `GET /api/spaces/[spaceId]/trash` + `POST/DELETE /api/trash/[kind]/[id]`. Restores reuse `restoreItemOp`; permanent delete is restricted to owners/admins, deletes SeaweedFS objects best-effort (`sceneFiles.storageKey` + `thumbnailKey`), and logs `scene.purged` / `collection.purged`.
- **Scoped Tokens:** Extend `listApiTokens` to return `allowed_*_ids` and add optional Space/Folder/Board checkboxes plus scope count badges on `/account`.
- **Folder Rules & Style Defaults:** `GET/PUT /api/spaces/[spaceId]/folders/[folderId]/context` reusing `getFolderContextOp`/`setFolderContextOp` with a Folder rules modal inside folders.

### 3. Hybrid bitmap proxy cache (`BUG-9` / `BUG-10`) and overlay perf
- Add `apps/web/src/app/s/[sceneId]/markdown/render-proxy.ts`:
  - Trigger rasterization only when a rendered Markdown SVG exceeds font overhead (`>= 1 MB`) or its pixel area is `>= 1.5M px` (or either edge exceeds `2048 px`). Normal blocks stay lossless vector SVGs with embedded fonts intact.
  - Cap proxy dimensions at `min(2, devicePixelRatio)`, `MAX_PROXY_EDGE = 2048`, and `MAX_PROXY_AREA = 4_000_000` preserving aspect ratio.
  - Verify `img.decode()` both before and after drawing to PNG (`BUG-10` gray rectangle guard), retry once at `1×` DPR on failure, and fall back to the original SVG if rasterization fails.
  - Cache proxies in a bounded `64 MB` `LruByteCache`, and re-check `renderSeq` after rasterization so stale renders never overwrite newer ones.
  - Keep lossless Markdown `source` and `options` in `customData` so editing and future exports stay exact.
- Cache canvas bounds in `connection-points.tsx` with `ResizeObserver` + passive scroll listener instead of calling `getBoundingClientRect()` on every animation frame.

### 4. Follow Me / Spotlight over volatile Socket.IO
- Validate ephemeral viewport messages in `apps/realtime/src/protocol.ts` via `viewportOf` (finite numbers, zoom clamped to `[0.05, 30]`, optional width/height `<= 16_000`).
- Relay `viewport` frames with `socket.volatile` (drops stale frames under congestion instead of queueing lag spikes) and relay `spotlight` toggles from editors only.
- Click any peer avatar in the presence bar to follow them; editors get a **Follow me / Spotlighting** toggle.
- Viewers compute aspect-fit framing from the presenter's viewport center so smaller screens never crop the active slide.
- Any local `wheel` or `pointerdown` on `.excalidraw__canvas` automatically exits follow mode and shows a non-blocking **Resume** pill.

## Consequences
- Zero database migrations required for this entire milestone.
- Existing PAT/MCP workflows remain untouched; docs (`STATUS.md`, `PLAN.md`) now reflect `v0.4.0` (62 MCP tools / 6 prompts).
- Heavy Markdown blocks render sharply on edit while zooming/panning at PNG blit speed and staying within Chromium's texture bounds.
- Remaining roadmap work (Notifications, Workshop tools, PDF/PPTX export, Offline IndexedDB queue, Dual-Pane Doc+Canvas, Layers panel, WCAG 2.1 AA outline, `.drawio`, Embeds, OAuth 2.1 for MCP, Space Libraries, `apps/worker`, SCIM/Back-Channel Logout/Audit UI/Air-gap) is tracked in [plan 0002](../plans/0002-v1-master-roadmap.md).

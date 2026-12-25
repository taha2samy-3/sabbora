# Sabbora v1.0 Master Roadmap & Whiteboard Improvement Plan

> **Date:** 2026-12-25 · **Baseline:** `origin/main` @ `940ad57` (PRs #1–#7 merged, `v0.3.0` + `feat/mcp-libraries`)
> **Stack:** Next.js 16.5.2 · React 19 · `@excalidraw/excalidraw` 0.18.1 · `apps/realtime` (Socket.IO + Valkey) · Drizzle/Postgres 17 · SeaweedFS · Kroki · Keycloak OIDC · Helm · 62 MCP tools / 6 prompts
> **Constraint:** Follow [AGENTS.md](../../apps/web/AGENTS.md) before Next.js 16 edits. Never run Helm/kubectl against `do-fra1-prod` (use `kind`/`k3d` only).

---

## 0. Current Baseline & What We Will NOT Re-Build

Already live in [schema.ts](../../packages/db/src/schema.ts) (`0000`–`0008`, 24 tables) and MCP server (`62 tools`, `6 prompts`):
- Per-user server libraries (`user_libraries`) + catalog/Iconify server-side download ([ADR 0041](../../docs/decisions/0041-excalidraw-libraries.md)).
- Single docked 5-tab sidebar (**Search · Library · Comments · Notes · Presentation**), Sticky Notes linked to Notes, Comments with `@mentions`/`via_ai`/resolve, Presentation mode with laser pointer ([ADR 0043](../../docs/decisions/0043-comments-and-presentation.md)).
- AI workspace backend (`collections.rules_md`, `style_defaults`, `scene_versions`, `scene_links`, `scene_search_index` GIN, `templates`, `api_tokens.allowed_*_ids`), delta saves with fractional z-order, Valkey AI pause & rate limit, realtime catch-up on `welcome` ([ADR 0040](../../docs/decisions/0040-review-fixes-token-scope-and-saves.md), [ADR 0042](../../docs/decisions/0042-ai-workspace-delta-saves-cad.md)).
- Markdown GFM, Arabic Marhey font, MathJax, Mermaid, PlantUML (Kroki), Shiki, images-in-Markdown, Dark mode, Teams popup/tab auth, Helm chart.

> [!IMPORTANT]
> Local `main` is behind `origin/main` (`0128cc7` vs `940ad57`), and current checkout is `feat/mcp-libraries` (`c790ddf`). Fast-forward local `main` before creating any implementation branch: `git checkout main && git pull --ff-only`.

---

## Architecture & Phase Map

```mermaid
flowchart LR
  A["Phase A: Quick Wins\n(Existing DB -> UI + Docs)"] --> B["Phase B: Collab & Export\n(Notifications, Follow Me, Workshop, PDF/PPTX)"]
  B --> C["Phase C: Whiteboard Core\n(BUG-9/10, Offline, Dual-Pane, A11y, .drawio)"]
  A --> C
  B --> D["Phase D: AI / MCP v2\n(OAuth 2.1, Space Libraries, Git Sync)"]
  C --> E["Phase E: Enterprise & Ops\n(Worker, SCIM, Back-Channel, Audit/SIEM, Air-gap)"]
  D --> E
```

| Phase | Goal | New Migrations | Risk | Est. Effort |
|---|---|---|---|---|
| **A** | Expose built backend features + fix doc drift | None | Low | Small–Medium |
| **B** | Meeting/workshop parity + PDF/PPTX exports | `0009`, `0010` | Medium | Medium |
| **C** | **Whiteboard core UX, speed, reliability & `.drawio`** | None (or optional embed table in `0010`) | Medium–High | Large |
| **D** | OAuth 2.1 for MCP, Shared Space Libraries, Git Sync | `0011` | Medium | Medium |
| **E** | `apps/worker`, SCIM 2.0, Back-Channel Logout, Audit/SIEM, Ops | `0012` | High (security/infra) | Large |

---

## Phase A — Finish Existing Backend Features & Docs Hygiene

Highest ROI with zero new database tables.

### A.1 Docs Drift Cleanup
- Update [STATUS.md](../../docs/STATUS.md): mark PR #7 (`feat/mcp-libraries`) merged, update MCP count (`14 tools` → `62 tools / 6 prompts`), clear stale unchecked PR #1/#2/#3 items.
- Update [PLAN.md](../../PLAN.md): replace stale initial draft references (Next.js 15 / MinIO / Better Auth) with a link to current ADRs and this v1.0 roadmap.

### A.2 Version History UI (uses `scene_versions`)
- **Backend:** Add REST endpoints under `apps/web/src/app/api/scenes/[sceneId]/versions/route.ts` (`GET` list with actor/label/timestamp/element count, `POST` manual checkpoint) and `.../versions/[versionId]/route.ts` (`GET` preview JSON/metadata, `POST` restore). Reuse existing MCP checkpoint/restore logic in `server-extras.ts` — **always create an automatic safety checkpoint before restoring** (matching ADR 0040).
- **UI:** Add a **History** drawer (or 6th compact icon tab in sidebar, keeping header clean) showing timeline, manual "Save Checkpoint" input, element diff summary (`+added / ~modified / -deleted` computed in a pure helper), and **Restore** with confirmation dialog.
- **Realtime:** After restore, broadcast update over `board-event` / server delta so open peers reconcile immediately.

### A.3 Trash UI (uses `scenes.deletedAt`, `collections.deletedAt`)
- **Backend:** Expose `GET /api/spaces/[spaceId]/trash`, `POST /api/trash/[kind]/[id]/restore`, and `DELETE /api/trash/[kind]/[id]` (permanent delete, owner/admin only, audit-logged, purges SeaweedFS blobs for deleted scenes). Enforce `effectiveAccess`.
- **UI:** Add a **Trash** link in [spaces/[spaceId]/page.tsx](../../apps/web/src/app/spaces/[spaceId]/page.tsx) (e.g., `?view=trash`) listing deleted boards/folders with deleter, deletion time, retention countdown, **Restore**, and **Delete permanently**.

### A.4 Global Search (`Cmd+K`) + Backlinks Panel (uses `scene_search_index`, `scene_links`)
- **Fix ADR 0040 Known Limit:** In the current search path, `search_content` checks access on a single batch of up to 200 hits per query. Refactor into **keyset-paginated SQL/batch loop** (fetching accessible board IDs or joining access-eligible `scenes` / looping batches until `limit` accessible results are gathered or corpus exhausted) so a busy workspace with >200 non-accessible hits never hides accessible matches.
- **Backend:** Add `GET /api/search?q=&type=board|note|comment|element&spaceId=` and `GET /api/scenes/[sceneId]/links` (returning both outgoing links and incoming **backlinks** with element snippet/context). Keep PostgreSQL `to_tsvector('simple', content)` GIN index for Arabic + English.
- **UI:**
  - Global `Cmd+K` / `Ctrl+K` command palette mounted in [app-header.tsx](../../apps/web/src/app/app-header.tsx) and board editor (supporting keyboard navigation, quick-open recent boards, jump directly to `/s/<id>?el=<elId>`).
  - Compact **Backlinks** section inside the existing **Search** sidebar tab (no tab bloat).

### A.5 Scoped Tokens UI & Folder Rules UI
- **Scoped Tokens:** Extend [tokens.tsx](../../apps/web/src/app/account/tokens.tsx) and `actions.ts` to pick `allowedSpaceIds`, `allowedCollectionIds`, and `allowedSceneIds` via searchable multi-select backed by existing `/api/spaces` & `/api/search/targets`. Show scope badges on existing tokens.
- **Folder Rules & Style Defaults:** Add a **Folder Settings** dialog on `/spaces/[spaceId]` to edit `collections.rulesMd` (Markdown preview) and `collections.styleDefaults` (default font/look/palette/grid/arrow style), inherited by both AI MCP calls (`get_board.location`) and new boards.

---

## Phase B — Collaboration, Meetings & Exports

Brings Miro / FigJam / Confluence Whiteboards parity to team rituals and executive sharing.

### B.1 Mention Notifications (In-App + Email + Teams)
- **Migration `0009_notifications.sql`:**
  ```sql
  notifications (
    id text pk, user_id text fk users, actor_id text fk users,
    kind text, -- 'comment_mention' | 'comment_reply' | 'board_share' | 'note_mention'
    scene_id text fk scenes, thread_id text, comment_id text, element_id text,
    payload jsonb, read_at timestamptz, created_at timestamptz
  ) -- index (user_id, read_at, created_at desc)
  notification_prefs (user_id text pk, email_enabled bool, teams_webhook_url text, digest_mode text)
  ```
- **Delivery:**
  - Trigger on `@mention` in `comments` and `scene_notes`, replies to subscribed threads, and board shares.
  - Real-time push via Valkey pub/sub → `apps/realtime` user room (`user:<userId>`) → bell badge in `app-header.tsx` & board top bar.
  - Email via `nodemailer` using existing SMTP env (tested against Mailpit in Compose/CI) with direct deep link `/s/<sceneId>?el=<elementId>&thread=<threadId>`.
  - Optional outgoing Teams Incoming Webhook / Workflow card per user or space.

### B.2 Follow Me / Spotlight Mode
- **Research-backed pattern:** Ephemeral viewport state must use **`socket.volatile.emit`** so congested TCP buffers drop stale frames instead of causing rubber-banding.
- **Protocol ([protocol.ts](../../apps/realtime/src/protocol.ts)):**
  - Add `viewportOf(payload)` validating `{ scrollX, scrollY, zoom, width, height }` (finite numbers, bounded zoom `[0.05, 30]`).
  - Add `follow` events: `spotlight:start` / `spotlight:stop` (editor/presenter only), `viewport` (throttled **60–100 ms**, emitted via `socket.volatile`).
- **UX ([live.ts](../../apps/web/src/app/s/[sceneId]/live.ts) & [presentation-panel.tsx](../../apps/web/src/app/s/[sceneId]/presentation/presentation-panel.tsx)):**
  - Click any peer's avatar in presence bar → *"Follow [Name]"*.
  - Toggle *"Follow me"* inside Presentation mode to sync slide changes + viewport + laser pointer.
  - **Auto-breakout rule:** Local `wheel` / `pointerdown` pan automatically sets `isFollowing = false` and shows a non-blocking pill: *"Stopped following [Name] · Resume"*.
  - Smoothly center target viewport using `scrollX/Y` + aspect-fit zoom clamped so viewers on smaller laptops still see the presenter's full slide/focus area.

### B.3 Workshop Tools (Timer, Dot Voting, Reactions/Stamps)
- **Migration `0010_workshop.sql`:**
  - `voting_sessions (id, scene_id, title, max_votes_per_user, anonymous bool, status, ends_at, created_by)`
  - `element_votes (session_id, element_id, user_id, count, pk(session_id, element_id, user_id))`
  - `element_reactions (scene_id, element_id, user_id, emoji, pk(scene_id, element_id, user_id, emoji))`
  - Shared timer stored in Valkey (`timer:<sceneId>`) with `{ endsAt, durationMs, pausedRemainingMs, startedBy }` + relayed on `board-event`.
- **UX:** Minimal floating **Workshop** popover inside board top bar (Timer countdown pill with gentle chime, Voting setup / live remaining dots / reveal results heatmap overlay, Stamp/Emoji quick-bar for stickies & shapes). MCP optional read-only tool `get_vote_results` so AI can summarize brainstorming outcomes.

### B.4 Presentation Exports — Multi-Page PDF & Editable `.pptx`
- **Dependencies:** `pptxgenjs`, `jspdf`, `svg2pdf.js`, `pdf-lib`.
- **Shared pipeline:** Reuse `orderFrames()` from `slides.ts` and Excalidraw's `exportToSvg({ exportingFrame })`.
- **Multi-page PDF (`exportSlidesPdf`):**
  - Default: Vector-to-vector via `jspdf` + `svg2pdf.js` (crisp infinite zoom, small files, clickable internal links if needed), `pdf-lib` post-pass for document metadata, page labels, and optional watermark.
  - **Critical Arabic/RTL caveat:** Test `svg2pdf.js` with `Marhey` and `IBM Plex Sans Arabic` ligatures/bidi. Where Arabic text shaping or embedded foreignObject/MathJax/Mermaid SVGs render incorrectly in `svg2pdf.js`, automatically fall back **per slide** to a high-DPI (`2x`) Canvas/PNG raster embed so Arabic never renders disconnected or reversed.
- **Editable PowerPoint `.pptx` (`exportSlidesPptx`):**
  - 16:9 widescreen (`LAYOUT_WIDE` / `13.333" × 7.5"`), proportional scaling from frame bounds.
  - Map native Excalidraw primitives → editable PowerPoint objects (`rectangle`/`ellipse`/`diamond` → `addShape`, `text` → `addText` with `rtlMode: true` for Arabic runs, `arrow`/`line` → connectors/lines).
  - Rasterize rich Markdown/Mermaid/PlantUML blocks & icons as crisp `2x` transparent PNG images via `addImage({ data })` to preserve exact Shiki/MathJax/Arabic typography.
  - Note: heavy exports (>20 slides) will later offload to `apps/worker` (Phase E.1).

---

## Phase C — Whiteboard Core Improvement Plan

A dedicated engineering track addressing every bottleneck, UX gap, and reliability risk on the canvas itself.

### C.1 Zoom/Pan Performance & Large Canvas Stability (`BUG-9` & `BUG-10`)
**Root cause in current code:**
- [smooth-zoom.ts](../../apps/web/src/app/s/[sceneId]/smooth-zoom.ts) already flips `shouldCacheIgnoreZoom: true` with `SETTLE_MS = 350`, but Excalidraw still throws away and re-renders **huge full-resolution SVGs** (with embedded fonts/data URLs) inside `<canvas>` on every settle tick (~280 ms freeze per step in `BUG-9`).
- `BUG-10` (a `1734×3132` Markdown block rendering as a gray rectangle once) points to browser GPU/backing-store limits (`canvas`/SVG texture cap or oversized decode under memory pressure).

**Targeted fixes:**
1. **Hybrid SVG ↔ Raster Bitmap Proxy Cache (`packages/rich-blocks` + [markdown-blocks.tsx](../../apps/web/src/app/s/[sceneId]/markdown/markdown-blocks.tsx)):**
   - Threshold: when a Markdown block's SVG exceeds `> 100 KB` or rendered area exceeds `> 1.5M px`, generate a **2× DPR capped PNG/`ImageBitmap` proxy** (clamped to max edge `2048 px` / total area `<= 4M px` so Chromium never allocates an invalid texture).
   - Keep source SVG authoritative in `customData`/SeaweedFS for export and edits; swap to the cached bitmap while actively zooming/panning (or permanently for display at low zoom `< 0.5`), and re-render crisp SVG **only once** after settle when zoom `>= 0.75` and block intersects the viewport.
   - Store proxies in an **LRU cache** (e.g., max 64 MB estimated decoded bytes) evicted on board switch or low memory.
2. **Oversized Block Tiling / Hard Guard (`BUG-10`):**
   - When a Markdown block's natural height exceeds `2000 px`, render via **vertical slices (tiles)** (or warn + suggest splitting into two blocks) and cap raster dimensions cleanly. Verify decoded `img.decode()` succeeds before replacing the displayed `fileId`; on failure, retry once at `1×` DPR and log telemetry instead of leaving a gray box.
3. **Abortable Async Renders:**
   - Wire `AbortController` / monotonic generation tokens into `renderMarkdown()` and Mermaid/PlantUML updates so rapid resize/typing cancels stale renders before they consume CPU or overwrite newer output.
4. **Overlay & Minimap Frame Hygiene:**
   - Guard [connection-points.tsx](../../apps/web/src/app/s/[sceneId]/connection-points.tsx) resize (`getBoundingClientRect`) behind a `ResizeObserver` instead of checking every draw frame.
   - Reuse a single `requestAnimationFrame` dirty-flag scheduler for note badges, comment pins, and minimap so panning never causes layout thrashing.
5. **Virtual / Viewport-Aware Decoding:**
   - Only pre-decode/re-render Markdown blocks inside `viewport + 1 screen margin`; keep offscreen heavy blocks at their low-memory placeholder/proxy until scrolled into view.

**Performance budget (verified in CI/Playwright trace at 4× CPU throttling):**
- Zoom step main-thread block: **< 50 ms** (down from ~280 ms).
- Pan on 200-element board with 10 large Markdown blocks: **>= 50 FPS**.
- Zero gray-box regressions on `2000×4000` Markdown stress test.

### C.2 Connection Points & Arrow Ergonomics
Building on [connection-points.tsx](../../apps/web/src/app/s/[sceneId]/connection-points.tsx) and `connectors.ts`:
- **Touch & HiDPI ergonomics:** Increase `SNAP_PX` dynamically when `pointerType === "touch"` (e.g., `24px` vs mouse default) and add a subtle animated target ring + shape highlight on the active snap edge so users see *which* anchor they're locking onto.
- **Orthogonal / Smart Routing Toggle:** Expose the existing MCP `routing: "straight" | "orthogonal" | "avoid"` option in the arrow format bar (or quick action on selected arrows) so humans get the same AutoCAD-clean routing the AI uses.
- **Auto-Rebind & Detach Hint:** When pasting shapes + arrows together or dragging an arrow endpoint near a disconnected shape, show snap indicators cleanly; preserve `customData.connect` IDs remapped on duplicate/paste.
- **Draggable Arrow Labels:** Support slight perpendicular offset metadata on arrow labels so overlapping labels on bidirectional arrows separate cleanly.

### C.3 Dual-Pane Document + Canvas Mode (Eraser.io UX)
- **Layout:** Optional split-pane toggle in board top bar (*Doc | Split | Canvas*), resizable divider with keyboard arrow support (`aria-orientation="vertical"`).
- **Source & Parity:** Reuse CodeMirror editor from `@sabbora/rich-blocks/editor` + existing `import_markdown` / `export_board_markdown` helpers.
  - Clicking a `#el=<id>` link or heading in the Doc pane smoothly pans/zooms and pulses the target element/frame on the canvas.
  - Clicking a frame/shape on the canvas highlights and sync-scrolls the matching section in the Doc pane (`selection parity`).
  - Keep Doc pane content stored as a dedicated board note (`kind: "doc"` or primary document pointer) so no breaking schema change is required and realtime sync (`board-event`) works out of the box.

### C.4 Canvas UX, Design Tokens, Layers, Offline Queue & Accessibility

| Sub-area | Concrete Work | Target Files |
|---|---|---|
| **Offline-First Save Queue** | Add `idb` (lightweight IndexedDB wrapper) with `scene_snapshots` + `offline_mutation_queue`. Intercept failed autosaves / disconnected state, write deltas locally, show non-blocking amber pill (*"Offline — changes saved locally"*), and flush chronologically on `socket.on('connect')` / `online` event before reconciling via `GET /api/scenes/[sceneId]` + Excalidraw `version` / `versionNonce` LWW. | `save-helpers.ts`, `board-editor.tsx`, `live.ts` |
| **Layers Panel** | Add collapsible **Layers** section (inside Search/canvas menu or compact sidebar view) reading existing `customData.sabbora.layer`: toggle visibility, lock/unlock, rename, assign selected elements, drag-reorder layer z-order via fractional indexing. | `board-editor.tsx`, new `layers-panel.tsx` |
| **Design Token Migration** | Replace remaining hand-written CSS in [notes-panel.tsx](../../apps/web/src/app/s/[sceneId]/notes/notes-panel.tsx) and [markdown-blocks.tsx](../../apps/web/src/app/s/[sceneId]/markdown/markdown-blocks.tsx) with `ui.tsx` tokens; verify Dark/Light contrast ratios (**>= 4.5:1** text, **>= 3:1** UI/borders/arrows). | `ui.tsx`, `globals.css`, `notes-panel.tsx`, `markdown-blocks.tsx` |
| **WCAG 2.1 AA Canvas Accessibility** | Add structured **Outline / Screen Reader Tree** modal/drawer (Frames → Shapes/Connections → Markdown headings → Notes/Comments), logical `Tab` order (Header → Doc/Sidebar → Toolbar → Canvas), `aria-activedescendant` arrow-key hopping between connected nodes, high-contrast focus rings, and 200% browser zoom layout test. | `board-editor.tsx`, new `canvas-outline.tsx` |
| **Mobile & Tablet Touch** | Render sidebar as a responsive bottom sheet (`< 768px`), enlarge Markdown block resize handles for touch targets (`>= 44×44` hit box), prevent accidental scroll-trapping between canvas pinch-zoom and browser zoom, hide hover-only hints on touch devices. | `board-editor.tsx`, `globals.css`, `markdown-blocks.tsx` |
| **Atomic Undo/Redo** | Ensure multi-element actions (checkbox toggle, sticky ↔ note sync, layer z-order reorder, slide reorder) push cleanly onto Excalidraw's undo history via `captureUpdate: CaptureUpdateAction.IMMEDIATELY` / grouped state updates so `Ctrl+Z` never leaves partial state. | `sticky-notes.tsx`, `markdown-blocks.tsx`, `presentation-panel.tsx` |

### C.5 `.drawio` Import/Export & Secure Read-Only Embeds
- **`.drawio` (mxGraph XML) Import/Export:**
  - Dependencies: `pako` + `fast-xml-parser`.
  - Import pipeline: extract `<diagram>` payload → if compressed (non-`<mxGraphModel>` start), run `atob` → `pako.inflateRaw(bytes)` (raw DEFLATE, windowBits `-15`) → `decodeURIComponent` → `fast-xml-parser`. Support multi-page `.drawio` files (map each `<diagram>` tab to an Excalidraw **frame/slide**!). Map `mxCell` styles (`ellipse`, `rhombus`, rounded `rect`, dashed stroke, fill/stroke colors, `source`/`target` edge bindings + waypoints), strip untrusted HTML tags safely.
  - Export pipeline: reverse-map shapes/bound arrows/frames into valid uncompressed `<mxfile><diagram><mxGraphModel>` XML (opens natively in draw.io Desktop & web).
  - Add file drop support (`.drawio`, `.xml`) alongside `.mmd`/`.puml`/`.md` and MCP tool `import_drawio` / `export_drawio` (optional follow-up).
- **Secure Read-Only Embeds (Confluence / Notion / GitHub PRs):**
  - Route: `/embed/[token]` backed by existing `share_links` (add `embedAllowedOrigins` or `allowEmbed` boolean column in `0010` + instance allowlist env `EMBED_FRAME_ANCESTORS`).
  - Extend the existing Teams CSP `frame-ancestors` middleware pattern ([ADR 0033](../../docs/decisions/0033-teams.md)) strictly for `/embed/*` routes — keep all other routes locked to `frame-ancestors 'none'` when Teams is disabled.
  - Lightweight viewer-only render mode (pan/zoom, `?el=<id>`, `?theme=dark|light`, click link to *"Open in Sabbora"*).

---

## Phase D — AI / MCP v2 & Ecosystem Differentiators

### D.1 OAuth 2.1 for MCP (Keep PATs as Fallback)
Standards-compliant discovery & token binding for Claude Desktop, Cursor, and enterprise AI gateways:
- **Mandatory rules:** Authorization Code + **`PKCE S256`** only (no implicit or password grants).
- **RFC 9728 (Protected Resource Metadata):**
  - Add `GET /.well-known/oauth-protected-resource` returning `{ resource: "<APP_URL>/api/mcp", authorization_servers: ["<KEYCLOAK_ISSUER>"], scopes_supported: ["mcp:read", "mcp:write"] }`.
  - When `/api/mcp` receives no token or an invalid token, respond `401` with header:
    `WWW-Authenticate: Bearer resource_metadata="<APP_URL>/.well-known/oauth-protected-resource", scope="mcp:read"`
- **RFC 8414 (Authorization Server Metadata):** Native in **Keycloak 26.4+** (`/.well-known/oauth-authorization-server`). Document realm/client setup in `deploy/helm/README.md` and dev Keycloak realm JSON.
- **RFC 8707 (`resource` parameter / `aud` binding):** Validate JWT signature via cached JWKS (`jose`), enforce `iss`, `exp`, `aud` matches `<APP_URL>/api/mcp`, and enforce `mcp:read` vs `mcp:write` scopes on every MCP tool call. Support optional **RFC 7591 Dynamic Client Registration** where enabled in Keycloak.
- **Backward compatibility:** Accept `Authorization: Bearer sab_...` PATs first (prefix check) before JWT verification so existing scripts & CI keep working untouched.

### D.2 Shared Space Libraries
- **Migration `0011_space_libraries.sql`:**
  ```sql
  space_libraries (
    space_id text pk fk spaces on delete cascade,
    items jsonb not null default '[]',
    sources jsonb not null default '[]',
    version integer not null default 1,
    updated_by text fk users,
    updated_at timestamptz not null default now()
  )
  ```
- Reuse pure merge/sanitize/lock helpers from `apps/web/src/lib/library-core.ts` ([ADR 0041](../../docs/decisions/0041-excalidraw-libraries.md)).
- Access: editors/owners add/update/install items; viewers/commenters can read and place copies.
- UI: Segmented toggle (**My Library | Space Library**) inside the Library sidebar tab.
- MCP: Extend `list_library` / `place_library_items` / `add_to_library` with `scope: "personal" | "space" | "all"`.

### D.3 Live Git / Repo Sync (Optional Post-v1 Differentiator)
- Signed webhook endpoint `POST /api/webhooks/git/[bindingId]` (HMAC SHA-256 verification for GitHub / GitLab).
- Table `git_board_syncs` (in `0011` or `0012`) mapping `(repo, branch, pathGlob)` → `(sceneId, managedFrameId)`.
- Re-renders changed `.mmd`, `.puml`, `.md`, or generated architecture fragments inside the **managed frame only** (never overwrites human annotations outside it) and logs a checkpoint in `scene_versions`.

---

## Phase E — Enterprise Security, Compliance & Operations

### E.1 `apps/worker` (BullMQ + Playwright/Chromium / `resvg` + `sharp`)
Completes the deferred P1.5 architecture so AI writes look finished *before* anyone opens a browser:
- New workspace package `apps/worker` sharing `@sabbora/db`, `@sabbora/rich-blocks`, `@sabbora/shared`, connected to existing **Valkey** (BullMQ) and **SeaweedFS**.
- Queues:
  1. `render-markdown`: Claims pending MCP Markdown/Mermaid/PlantUML blocks (same Valkey lock semantics as `render-claim`), renders SVG/PNG headlessly via `resvg` + `sharp` (or Playwright Chromium for Shiki/MathJax/Arabic complex layout), uploads to SeaweedFS, publishes realtime `board-event`.
  2. `render-thumbnail`: Generates crisp board thumbnails server-side after MCP or editor saves.
  3. `export-job`: Async heavy PDF/PPTX/PNG exports returning download URL.
  4. `maintenance`: Trash retention purge, orphaned SeaweedFS blob GC, search link reindex.
- Add `worker` deployment (with HPA option & resource limits) to `docker-compose.yml` and `deploy/helm/sabbora`.

### E.2 Admin Console, Audit Log UI & SIEM Streaming
- **Migration `0012_enterprise.sql`:**
  - `siem_sinks (id, name, kind, endpoint_url, secret_enc, enabled, last_status, last_sent_at)` (`webhook` | `otlp_http` | `syslog_tls`).
  - `scim_tokens (id, name, token_hash, last_used_at, revoked_at, created_by)`.
  - `instance_settings (key pk, value jsonb, updated_by, updated_at)` (trash retention days, embed allowlist, external image proxy toggle).
- **UI:** Admin-only `/admin` area (`instanceRole === 'admin'` or `root`):
  - **Audit Log Viewer** (`/admin/audit`): paginated table over existing `audit_logs`, filter by actor, action, target, IP, date range, plus streaming **CSV / JSON export**.
  - **SIEM Forwarding:** Background batch sender (in `apps/worker` or short-lived non-blocking queue) emitting structured JSON/OTel log events to SigNoz / Splunk / Datadog with exponential backoff + delivery status indicator.
  - **Instance Settings** (retention policy, embed origins, external image proxy flag, SCIM token generator).

### E.3 OIDC Back-Channel Logout 1.0
Instant session & WebSocket termination when an SSO logout occurs in Keycloak / Okta / Entra:
- **Endpoint:** `POST /auth/backchannel-logout` (`application/x-www-form-urlencoded`, field `logout_token`).
- **Strict spec validation (`jose` against cached Keycloak JWKS):**
  1. Valid signature, `iss === OIDC_ISSUER`, `aud` contains `OIDC_CLIENT_ID`.
  2. `events` object **must contain** key `"http://schemas.openid.net/event/backchannel-logout"`.
  3. **`nonce` claim must NOT be present** (reject with `400`).
  4. Must contain `sid` and/or `sub`.
  5. Record `jti` briefly in Valkey (`bcl:jti:<jti>`, TTL `5m`) to prevent replay.
- **Session termination:** Delete/revoke matching Postgres `sessions` (by `idp_sid` column added in `0012`, or `identities.subject = sub`), publish `session:revoked` on Valkey → `apps/realtime` immediately closes all sockets tied to those `sessionId`s with reason `signed-out`.
- **Keycloak config:** Enable `Backchannel Logout Session Required: On` and point `Backchannel Logout URL` to `<APP_URL>/auth/backchannel-logout`.

### E.4 SCIM 2.0 Provisioning & Deprovisioning
- **Endpoints:**
  - `GET/POST /api/scim/v2/Users`, `GET/PUT/PATCH/DELETE /api/scim/v2/Users/[id]` (`DELETE` returns `204`).
  - `GET/POST /api/scim/v2/Groups`, `GET/PUT/PATCH/DELETE /api/scim/v2/Groups/[id]`.
  - Bearer auth verified against hashed `scim_tokens` (timing-safe comparison).
- **Deprovisioning synergy:** SCIM `DELETE` or `PATCH { active: false }` sets `users.status = 'deactivated'`, `deactivatedAt = now()`, revokes **all** Postgres `sessions` + `api_tokens`, and publishes `session:revoked` on Valkey. (SCIM handles lifecycle; Back-Channel Logout handles active SSO runtime logout.)
- Return standard RFC 7644 error payloads (`urn:ietf:params:scim:api:messages:2.0:Error`).

### E.5 Security Hardening & Production Readiness Checklist
- **P0.10 Auth Security Review:** CSRF origin checks on every state-changing route, session fixation check (rotate cookie on login/privilege change), rate limit `/auth/login`, `/auth/callback`, `/root/login`, `/root/totp`, and `/api/scim/*` via Valkey `rate-limit.ts`.
- **External Markdown Image Proxy (ADR 0038 deferred):** Optional admin flag; `GET /api/image-proxy?url=...` with strict **SSRF guard** (resolve DNS, block RFC 1918/loopback/link-local/metadata IPs `169.254.169.254`, reject redirects), MIME/magic-byte check (`image-check.ts`), max 5 MB, Valkey/SeaweedFS cache.
- **Helm Validation:** Test `deploy/helm/sabbora` (with `worker` & OAuth/SCIM env vars) on a local **`kind`/`k3d`** cluster — **never `do-fra1-prod`**.
- **Microsoft Teams:** Real-tenant test over HTTPS (popup login + pinned tab) + confirm Entra ID SSO requirement.
- **Shrink `tools` image:** Multi-stage/alpine cleanup (`~960 MB` → target `< 250 MB`, [ADR 0018](../../docs/decisions/0018-tools-image.md)).
- **Air-gapped Bundle (`P4.8`):** `scripts/bundle.sh` exporting pinned container images, Helm chart, offline fonts/Iconify snapshot pack (optional), internal CA TLS trust guidance (`NODE_EXTRA_CA_CERTS`), plus an offline CI job (`network: none` / internal-only proxy) proving zero external fetches.

---

## Database Migration Plan & New Dependencies

### Migrations (continue sequentially from `0008_comments.sql`)
- `0009_notifications.sql`: `notifications`, `notification_prefs`.
- `0010_workshop_and_embeds.sql`: `voting_sessions`, `element_votes`, `element_reactions`, `share_links.allow_embed` / `embed_origins`.
- `0011_space_libraries.sql`: `space_libraries`, optional `git_board_syncs`.
- `0012_enterprise.sql`: `sessions.idp_sid` (indexed), `siem_sinks`, `scim_tokens`, `instance_settings`.

*(Always generate matching Drizzle `meta/*_snapshot.json` files per ADR 0040!)*

### Proposed Packages (minimal, maintained, zero duplication)
| Package | Workspace | Purpose |
|---|---|---|
| `nodemailer` (+ `@types/nodemailer`) | `apps/web` | SMTP mention/share notifications (Mailpit-compatible) |
| `idb` | `apps/web` | Tiny typed IndexedDB offline snapshot + mutation queue |
| `pptxgenjs` | `apps/web` / `apps/worker` | Editable 16:9 `.pptx` slide export |
| `jspdf` + `svg2pdf.js` + `pdf-lib` | `apps/web` / `apps/worker` | Vector PDF slide export + metadata/merge/watermark |
| `pako` + `fast-xml-parser` | `apps/web` | `.drawio` raw DEFLATE + mxGraph XML import/export |
| `jose` | `apps/web` | OAuth 2.1 MCP JWT & OIDC Back-Channel Logout JWKS validation (reuse if already installed) |
| `bullmq` + `sharp` (optional `@resvg/resvg-js`) | `apps/worker` | Background render/thumbnail/export/maintenance queues |

---

## Key Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Arabic/RTL text breaks in `svg2pdf.js` or `pptxgenjs` | Detect Arabic characters / complex SVG blocks and fall back **per slide** to `2×` PNG raster embed; keep native editable shapes for Latin/geometry slides. Add Playwright screenshot assertions. |
| Offline queue conflicts with live AI/peer edits | Reconcile using Excalidraw `version` + `versionNonce` LWW + existing server merge (`mergeElements`) and `GET /api/scenes/[sceneId]` catch-up. Never overwrite newer server blocks blindly. |
| SSRF / XSS via `.drawio` HTML labels or image proxy | Strip HTML tags / sanitize SVGs with existing `image-check.ts`; block private IP ranges on DNS resolution + disable redirects on image proxy. |
| MCP OAuth 2.1 breaks existing PAT users | Detect `sab_` prefix first and route to PAT auth; validate JWT OAuth only otherwise. Test both paths in `e2e/mcp.spec.ts`. |
| Chromium GPU gray box (`BUG-10`) on huge blocks | Cap proxy canvas edge at `2048 px` / `<= 4 MP`, tile blocks `> 2000 px`, verify `img.decode()` before swapping `fileId`. |

---

## Suggested Execution Sequence (PR Slices)

1. **PR-A1:** Docs sync (`STATUS.md`, `PLAN.md`) + Global Search `Cmd+K` + Backlinks + fix ADR 0040 200-hit limit.
2. **PR-A2:** Version History UI + Trash UI + Scoped Tokens UI + Folder Rules UI.
3. **PR-C1 (Whiteboard Speed):** Hybrid bitmap proxy cache (`BUG-9`), oversized block tiling & decode guard (`BUG-10`), `AbortController`, `ResizeObserver` overlay cleanup, atomic undo.
4. **PR-B1 (Meetings):** Mention Notifications (`0009`) + Follow Me (`socket.volatile`).
5. **PR-B2 (Exports & Workshop):** Multi-page PDF & `.pptx` export + Timer / Voting / Reactions (`0010`).
6. **PR-C2 (Whiteboard UX & Interop):** Offline IndexedDB queue, Layers panel, Dual-Pane Doc+Canvas, design token migration + WCAG 2.1 AA outline, touch polish, `.drawio` import/export, `/embed/[token]`.
7. **PR-D1 (AI/Ecosystem):** OAuth 2.1 for MCP (RFC 9728/8414/8707) + Shared Space Libraries (`0011`).
8. **PR-E1 (Enterprise & Worker):** `apps/worker` (BullMQ) + Audit Log UI + SIEM + OIDC Back-Channel Logout + SCIM 2.0 (`0012`) + P0.10 security review.
9. **PR-E2 (Release Hardening):** `kind`/`k3d` Helm validation, `tools` image shrink, optional Image Proxy, Air-gapped bundle + offline CI.

---

## Verification Strategy (Every PR)
- **Unit (Vitest):** Pure helpers (`diffVersions`, `viewportOf`, `decodeDrawIoData` / `parseDrawIoXml`, offline LWW queue ordering, `effectiveAccess` search pagination, OAuth JWT `aud`/scope & Back-Channel Logout `nonce` rejection, SCIM patch/deprovision, Space Library merge).
- **E2E (Playwright in CI Compose stack):**
  - `A`: Create checkpoint → edit → restore via History UI; trash → restore; `Cmd+K` finds Arabic+English text across >200 records.
  - `B`: `@mention` sends email to Mailpit + live bell badge; Follow Me tracks presenter and breaks on local pan; PDF/PPTX downloads are non-empty valid files with Arabic slide test.
  - `C`: Zoom 5× on huge Markdown block (`4×` CPU throttle) stays smooth with zero gray rectangles; toggle offline → draw → reconnect → server has changes; `.drawio` roundtrip imports shapes/arrows; axe-core WCAG 2.1 AA checks on editor shell & outline drawer.
  - `D`: MCP `401` returns RFC 9728 `WWW-Authenticate`; OAuth PKCE S256 token works while wrong `aud`/scope fails; PAT fallback still passes; Space Library shared across `alice`/`bob`.
  - `E`: SCIM `DELETE /Users/:id` & Back-Channel `logout_token` immediately kick active WebSocket; `apps/worker` renders pending MCP Markdown block with zero browser open; offline Helm/air-gap smoke test.

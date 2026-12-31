# Sabbora: Status & Remaining Work

Last updated: 2026-12-31

All PRs #1–#15 are merged on `main` (commit `2571bce`), covering Phase 0–6, the **70-tool / 7-prompt MCP server**, Helm chart, Excalidraw libraries + Iconify logos, single docked sidebar, comments, presentation, Docs Foundation (`0009`), Bases views, Dual-Layer Graph, Book Mode, Split View (`Doc | Canvas`), Templates, Bookmarks, Mention Notifications (`0010`), Workshop/Embeds/Layers/PPTX/`.drawio`/Offline Queue (`0011`), PDF++/Smart Connections/Web Clipper/SM-2 Review (`0012`), Git Sync/OAuth 2.1/Audit/SCIM/SMTP (`0013`), 4-shard CI E2E, and the CI Flamegraph PR bot.

Commit-by-commit details are in [CHANGELOG](CHANGELOG.md), individual tasks in [phases](phases/README.md), and the rationale for every decision in [decisions](decisions/README.md).

## Pull Requests and releases

| PR | Contents | Status |
|---|---|---|
| #1 `mcp-layout` | MCP spatial awareness, release script | ✅ Merged |
| #2 `release-as-user` | Releases created under the maintainer's name | ✅ Merged |
| #3, #4 | AI workspace, delta saves, CAD tools, realtime catch-up | ✅ Merged ([ADR 0042](decisions/0042-ai-workspace-delta-saves-cad.md)) |
| #5 `fix/review-pr3-pr4` | 17 review fixes | ✅ Merged |
| #6 `fix/md-editor-blur` | Markdown editor closing at once in dev | ✅ Merged |
| #7 `feat/mcp-libraries` | Libraries + logos over MCP, one sidebar, library search, sticky notes, comments, presentation | ✅ Merged (`v0.4.0`) |
| #8 `feat/v1-phase-a-perf-followme` | Phase A UIs (Cmd+K search, backlinks, history, trash, scoped tokens, folder rules), bitmap proxy cache (BUG-9/10), Follow Me sync | ✅ Merged ([ADR 0044](decisions/0044-phase-a-ui-perf-followme.md)) |
| #9 `feat/phase1-docs-foundation` | Docs Foundation (`/d/[id]`), `0009_docs_and_books.sql`, Properties, transclusions, Arabic search normalization | ✅ Merged ([ADR 0045](decisions/0045-docs-canvas-book-mode.md)) |
| #10 `feat/phase2-3-docs-bases-graph-ci-perf` | Bases views, Dual-Layer Graph, Book Mode, 69 MCP tools / 7 prompts, 4-shard Compose E2E, Flamegraph PR bot, concurrent JIT auth fix | ✅ Merged ([ADR 0046](decisions/0046-perf-ci-flamegraph-sharding.md)) |
| #11 `feat/phase4a-perf-split-templates-notifications` | `layoutGraph` typed-array optimization, Split View (`Doc \| Canvas`), Templates, Bookmarks/Workspaces, Foldable Headings, Mention Notifications (`0010`) | ✅ Merged ([ADR 0047](decisions/0047-phase4a-perf-split-templates-notifications.md)) |
| #12 `feat/phase4b-workshop-embeds-offline-drawio-layers` | Workshop (timer/voting/reactions), `/embed/[token]`, Layers panel, zero-dep `.pptx` & PDF slides, `.drawio`, Offline IDB queue, WCAG focus, calibrated `rAF` zoom (`0011`) | ✅ Merged ([ADR 0048](decisions/0048-phase4b-workshop-embeds-offline-drawio-layers.md)) |
| #13 `feat/phase5-pdf-rag-clipper-review` | PDF++ (`/pdfs`, `/pdf/[id]`), Smart Connections (`local-hash-v1` + optional API), MCP #70 `find_related`, Web Clipper (`POST /api/clip`), SM-2 `#review` (`0012`) | ✅ Merged ([ADR 0049](decisions/0049-phase5-pdf-rag-clipper-review.md)) |
| #14 `feat/phase6-git-enterprise-hardening` | Living Git Sync (`git_bindings` + HMAC webhook), OAuth 2.1 discovery (RFC 9728/8414), Space Libraries, Admin Audit/SIEM, OIDC Back-Channel Logout 1.0, SCIM 2.0, zero-dep SMTP Mailpit notifier, P0.10 rate limit (`0013`) | ✅ Merged ([ADR 0050](decisions/0050-phase6-git-enterprise-security-hardening.md)) |
| #15 `fix/ui-polish-graph-kanban-pdfs` | Graph deduplicated edge keys & separated orphan layout, 5-col Kanban, Templates button polish, Workshop `05:00` default, single-row `/pdfs` form | ✅ Merged |
| #16 `feat/ux-redesign-speed-shares-labels` | Unified `[ + New board \| ▾ ]` split-button with instant spinner/no double-click, `POST /api/scenes`, non-blocking `audit()`, HTTP-safe `RouteProgress` bar, single-query breadcrumbs, miniature Doc preview cards, `<SharedWithBadge />` hover tooltips, inline `<CardMetaEditor />`, `?tag=` filter pills | ✅ Merged |
| #17 `feat/larger-board-navbar` | Larger `h-14` board & doc editor navbars (`18px` icons via `iconButton()`), dark/light-safe instant `Tip` tooltips, `AUTO \| RTL \| LTR` Doc direction toggle, Board Templates API & UI (`BUILTIN_TEMPLATES` + custom `templates`), `SplitDocPane` error/timeout handling | ✅ Merged |
| #18 `feat/obsidian-tier1-templates-modal` | Clean 3-row New menu + `<TemplatesModal />` gallery + card `Save as template`, Obsidian Tier 1 (Hover Page Preview, `>` Action Command Palette, `tag:`/`status:`/`kind:` search operators, Aliases, Daily Note, Outgoing/Broken Links) | ✅ Merged |
| #19 `feat/obsidian-tier2-properties-tasks-graph-composer` | Obsidian Tier 2 (`/properties` Tag Manager with global rename/merge, `/tasks` cross-doc checkbox hub, Note Composer Extract `H2` → Doc, `/graph` search, tag colors, pan/zoom & hover focus) | ✅ Merged |
| #20 `feat/obsidian-tier3-callouts-slides-voice` | Obsidian Tier 3 (Doc Markdown Slides `/d/[id]/slides`, Footnotes & foldable callout normalization, SeaweedFS Voice Note recorder & inline `<audio>` player) | ✅ Merged |
| #21–#23 | Tasks/Tags/Templates/Daily in the UI, task/callout/alias/extract fixes, task text opens the doc, `@`/`@@` people picker | ✅ Merged (`v0.5.0-rc.1`) |
| `fix/review-pr8-23` | Fixes from the PR #8–#23 review ([plan 0004](plans/0004-review-pr8-23-defects.md)): public embeds opt-in, MCP token scope, back-channel logout, **sharp Markdown blocks** (no stored PNG proxies + auto repair), **delete non-empty folders** (Trash batches), draw.io ids, doc restore, template images, SMTP, locks | ✅ Merged #25 (`v0.5.0`, [ADR 0051](decisions/0051-review-fixes-pr8-23.md)) |
| `feat/graph-forces-search-index` | Obsidian-style `/graph`: drag nodes, live force simulation, Graph settings (Filters · Groups · Display · Forces); search GIN/trigram indexes (`0014`) | ✅ Merged #26 (`v0.6.0`, [ADR 0052](decisions/0052-graph-forces-search-trigram.md)) |
| `feat/local-graph-random-wordcount` | Draggable Local graph (shared `useForceGraph`), Open random note, doc word count, IdP groups e2e diagnostics | ✅ Merged #27 (v0.7.0 not tagged: main CI hit the IdP flake) |
| `feat/mentions-ranking-graph-actions-infra` | Reply/edit comment notifications, relevance-ranked search, graph node menu + New linked note, slim tools image (276 MB), server SVG thumbnails, kcadm repair for the IdP flake | ⏳ PR ([ADR 0053](decisions/0053-notifications-ranking-graph-actions-thumbnails.md)) |

Releases: v0.1.0, v0.2.0, v0.3.0, v0.4.0, v0.5.0-rc.1, v0.5.0, v0.6.0 (images and Helm chart on GHCR, created with `scripts/release.sh`).

## What's Done

### Phase 0: Foundation
- mise and Docker Compose: Postgres, Valkey, Caddy, Keycloak, SeaweedFS, Kroki, and Mailpit.
- OIDC sign-in, root account with password + TOTP, and a Personal Space per user.
- GitHub Actions CI running lint, typecheck, unit tests, build, and then the full Compose stack with e2e tests.

### Phase 1: Editor
| Area | What's built |
|---|---|
| Boards | Boards and folders dashboard, Excalidraw with autosave, image and SVG uploads with content validation, thumbnails, and export/import |
| Markdown | Dedicated Markdown tool, GFM, per-line Arabic/English direction, Hand/Clean look, height control, CodeMirror editor, syntax highlighting (Shiki), and clickable checkboxes |
| Diagrams | In-browser Mermaid, PlantUML on self-hosted Kroki, math equations (MathJax), Mermaid-to-shapes conversion, and drag-and-drop for `.mmd`, `.puml`, and `.md` files onto the board |
| Notes | Side panel with Markdown notes linked to elements, color-coded severity levels, labels, and per-note text direction |
| Canvas | Minimap, arrow connection points, handwritten Arabic font, and smoother zoom |
| Code | Markdown and diagram engines extracted to `packages/rich-blocks` |

### Phase 2: Collaboration & Sharing
| Area | What's built | Reference |
|---|---|---|
| Sharing (P2.3–P2.4) | Share dialog for boards and folders: people and groups, folder permission inheritance, company-wide general access, expiring share links, Who has access, and Shared with me page. Access is computed in a single `effectiveAccess` function backed by table tests | [ADR 0030](decisions/0030-sharing-and-groups.md) |
| Groups (P2.5) | IdP groups synced on every login and refresh; local groups with managers, optional privacy, and nested IdP groups | ADR 0030 |
| Realtime (P2.1–P2.2) | `apps/realtime` with Socket.IO and Valkey: live edits, cursors, presence, and soft locks on Markdown blocks. 60-second auth tickets. Permission changes apply immediately. Saves merge per element with no 409 conflicts | [ADR 0031](decisions/0031-realtime.md) |
| Drag and drop | Drag a board or folder into another folder, or up via the breadcrumb. Folders cannot be dropped into themselves, and every move is recorded in the audit log | spec 04 §6.3 |
| Links (P2.6) | Element links `/s/<board>?el=<object>` open the board focused on the element with a highlight pulse, preserved across login. Board links inside shapes or Markdown open in-app. In the Markdown editor, `[[` suggests accessible boards and `@` suggests people. `/u/<id>` user profile page | [ADR 0032](decisions/0032-links.md) |
| Microsoft Teams (P2.7) | `TEAMS_ENABLED` allows only Teams to frame the app. Personal app in the sidebar and configurable tab to pin a board in any chat, channel, or meeting. Popup login followed by a Teams-specific session with a partitioned cookie. `mise run teams:package` builds the manifest, icons, and zip | [ADR 0033](decisions/0033-teams.md) |

### Beyond Phase 2
| Area | What's built | Reference |
|---|---|---|
| MCP server (P3.7) | Personal access tokens on `/account`, and `/api/mcp` with **62 tools and 6 prompts** (`server.ts`, `server-extras.ts`, `library-tools.ts`, `collab-tools.ts`): workspaces/folders/rules, boards, shapes/bound arrows, CAD layout/layers/frames/dimensions, Markdown/diagrams/SVG/images, libraries/Iconify logos, comments/slides, templates, checkpoints, search/backlinks/graph, and AI queue control. All scoped to the token owner's permissions with live updates | [ADR 0034](decisions/0034-mcp-and-tokens.md), [ADR 0039](decisions/0039-mcp-layout-and-prompts.md), [ADR 0041](decisions/0041-excalidraw-libraries.md), [ADR 0042](decisions/0042-ai-workspace-delta-saves-cad.md), [ADR 0043](decisions/0043-comments-and-presentation.md) |
| Helm chart (P4.6) | `deploy/helm/sabbora` with web, realtime, Kroki, optional bundled data stores, Ingress, NetworkPolicy, and auto-generated secrets. Images and chart are published to GHCR on every tag | [ADR 0035](decisions/0035-helm-chart.md) |
| UI/UX (P1.18) | Design system, header and avatar menu, redesigned Share dialog, and board top bar with breadcrumb, save status, and Notes | [ADR 0036](decisions/0036-ui-design-system.md) |
| Dark mode (P1.19) | Light / Dark / System from the avatar menu, synced with Excalidraw's built-in theme toggle | [ADR 0037](decisions/0037-dark-mode.md) |
| Images in Markdown (P1.20) | Board images in Markdown blocks and notes, paste/drop uploads, and MCP `upload_image` returning Markdown | [ADR 0038](decisions/0038-images-in-markdown.md) |
| MCP space and prompts (P3.7) | Bounds, free spots and boxes in answers, placement beside elements, `add_explanation`, and three workflow prompts | [ADR 0039](decisions/0039-mcp-layout-and-prompts.md) |
| AI workspace (P3.7, P3.3) | Folders, rules, trash, search and graph, checkpoints, CAD layout tools, templates, SVG, AI queue and pause, delta saves | [ADR 0042](decisions/0042-ai-workspace-delta-saves-cad.md), [ADR 0040](decisions/0040-review-fixes-token-scope-and-saves.md) |
| Libraries and logos (P3.5) | Per-person library on the server, catalog installs, MCP library tools, Iconify logos, arrow labels | [ADR 0041](decisions/0041-excalidraw-libraries.md) |
| One sidebar (P3.5) | Search · Library (with search) · Comments · Notes · Presentation, one toggle, sticky notes tool | [plan 0001](plans/0001-sidebar-like-excalidraw.md) |
| Comments (P3.4) | Threads on elements or spots, replies, mentions, resolve, live; MCP tools | [ADR 0043](decisions/0043-comments-and-presentation.md) |
| Presentation (P3.5) | Frames as slides, reorder, full-screen present mode; MCP tools | ADR 0043 |

## How We Test

- **Locally:** lint (Biome), typecheck, and unit tests (Vitest) only.
- **GitHub Actions on every PR:** build, then the full Docker Compose stack, then Playwright e2e with multiple users (alice, bob, carol, dave from Keycloak).

| e2e spec | What it tests |
|---|---|
| `board.spec.ts` | Editor, Markdown, diagrams, notes, and images |
| `dashboard.spec.ts` | Boards, folders, and drag-and-drop |
| `sharing.spec.ts` | Sharing with people, groups, and folders; general access; share links |
| `realtime.spec.ts` | Live edits, presence, merging, live permission changes, socket rejecting viewers and forged tickets, and soft locks |
| `links.spec.ts` | Element links, `[[` and `@`, and search hiding inaccessible boards |
| `teams.spec.ts` | When Teams is disabled, framing is blocked and Teams pages return 404 |
| `mcp.spec.ts` | Token from `/account` draws on a board via MCP, open editor renders Markdown and Mermaid, read-only/revoked tokens are rejected, and placement/explanations/prompts work |
| `mise run helm:check` | Lints and renders the Helm chart (no cluster required) |

## What's Left

### Phase A (Existing Backend → UI & Search)
- [x] Sync `docs/STATUS.md` and `PLAN.md` to `v0.4.0` reality.
- [x] Global search (`Cmd/Ctrl+K`, `/api/search`) + sidebar Backlinks/Links panel (`/api/scenes/[sceneId]/links`) + keyset-paginated search access check fixing ADR 0040's 200-hit limit (PR-A1).
- [x] Version History UI (`scene_versions` + diff preview + safety-backup restore), Trash UI (`?view=trash` + restore/purge), Scoped Tokens UI (`allowed_*_ids`), Folder Rules/Style Defaults UI (PR-A2).

### Phase B–E (Remaining Roadmap)
- [x] Follow Me / Spotlight live viewport sync over volatile Socket.IO channel with auto-breakout and Resume pill (Phase B.2).
- [x] Whiteboard speed foundations: DPR-capped bitmap proxy cache (`BUG-9`), `2048 px / 4 MP` cap + decode verification (`BUG-10`), `ResizeObserver` overlay cache (PR-C1).
- [ ] Test Teams on a real tenant. Requires HTTPS on `APP_URL` and a user with permission to upload a custom app.
- [ ] Test the Helm chart on a local test cluster (kind or k3d), **not** on the machine's current kube context (`do-fra1-prod`).
- [x] Docs Foundation (`0009`), Bases views (`Grid | Book | Table | Cards | Kanban`), Dual-Layer Graph (`/graph` + sidebar Local Graph + Unlinked Mentions), Book Mode (`/books/[id]` + `/print`), 69 MCP tools / 7 prompts (PR #9, PR #10).
- [x] 4-shard parallel Compose E2E + CI Performance, Flamegraph & Observability PR comment bot (PR #10).
- [x] Phase 4A (`0010`): `layoutGraph` typed-array optimization, empty-board zoom short-circuit, Doc+Canvas Split View, Templates (`ADR`/`RFC`/`Postmortem`/`Runbook`/`Chapter`), Bookmarks & Saved Split Workspaces, Foldable Headings, in-app Mention Notifications (PR #11).
- [x] Phase 4B (`0011`): Workshop tools (timer, voting, reactions), `/embed/[token]`, Layers panel, zero-dep OOXML `.pptx` & PDF slides, XXE-safe `.drawio` import/export, Offline IndexedDB queue, WCAG `:focus-visible`/reduced-motion, calibrated `rAF` zoom (PR #12).
- [x] Phase 5 (`0012`): PDF++ deep-link annotations, Smart Connections (`double precision[]` no-`pgvector` fallback + optional API + MCP #70 `find_related`), Web Clipper (`POST /api/clip`), Spaced Repetition `#review` (PR #13).
- [x] Phase 6 (`0013`): Living Git Sync webhook/PR comment helper, OAuth 2.1 discovery for MCP (RFC 9728/8414), Shared Space Libraries (`space_libraries`), Admin Audit Log UI + SIEM NDJSON/webhook, OIDC Back-Channel Logout 1.0, SCIM 2.0 (disabled safely when unset), zero-dep SMTP Mailpit notifier + job dispatcher, P0.10 `/auth/callback` rate limit (PR #14).
- [ ] External ops items: Teams real tenant upload, `kind`/`k3d` Helm validation (**not** `do-fra1-prod`), air-gapped offline mirror test (`P4.8`), and `tools` Docker image shrink (~960 MB).

### UI
- [ ] Migrate older views with hand-written classes (`notes-panel`, `markdown-blocks`) to `ui.tsx` over time.
- [ ] External images inside Markdown via a server-side proxy when enabled by an admin (ADR 0038, intentionally deferred).

### Waiting on External Input / Decisions
| Item | Needed |
|---|---|
| Teams testing | HTTPS and a user with tenant app-upload permissions |
| Teams SSO via Entra ID | Decision: do customers use Entra as their IdP? If yes, add popup-free login |

### Upcoming Phases
| Item | Details | Phase |
|---|---|---|
| Auth security review | CSRF, session fixation, and rate limiting on the OIDC callback | P0.10 |
| Version history | History tab + diff preview + restore UI done in PR #8 ([ADR 0044](decisions/0044-phase-a-ui-perf-followme.md)) | P3.3 |
| Comment notifications | ✅ Mentions on create/reply/edit and replies to thread participants ([ADR 0053](decisions/0053-notifications-ranking-graph-actions-thumbnails.md)) | P3.4 |
| Presentation extras | Present mode (ADR 0043) and Follow Me / Spotlight (ADR 0044, PR #8) done | P3.5 |
| Markdown M2, Links L2, Diagrams D2 | Second part of the specs | P3.6 |
| Worker & server-side thumbnails | 🟨 Server SVG thumbnails after MCP/restore saves done in-process ([ADR 0053](decisions/0053-notifications-ranking-graph-actions-thumbnails.md)); a BullMQ worker is still deferred | P1.5 (deferred) |
| Enterprise | Multiple IdPs, SCIM, admin console, retention, backup | Phase 4 |
| Air-gapped | Internal TLS, image bundle, and offline CI test | P4.8 |
| Shrink tools image | ✅ 1.89 GB → 276 MB via `@sabbora/tools` | [ADR 0053](decisions/0053-notifications-ranking-graph-actions-thumbnails.md) |

### Open Bugs
| ID | Issue | Status |
|---|---|---|
| BUG-10 | A large Markdown block (1734×3132) rendered as a gray rectangle instead of its content | Guarded in PR #8: dimensions clamped `<= 2048 px` / `<= 4 MP` + `img.decode()` verification + `1×` DPR retry ([ADR 0044](decisions/0044-phase-a-ui-perf-followme.md)) Revised 2026-12-30 ([plan 0004](plans/0004-review-pr8-23-defects.md) A1): the capped PNG made long blocks blurry for everyone; boards now always store the SVG, proxies are on-screen only for SVGs ≥ 1 MB at 2–4× |
| BUG-9 | Zooming a large Markdown block is sluggish (~280ms per step) | Improved in PR #8: oversized SVGs (`>= 1 MB`, `>= 1.5M px`, or `> 2048 px`) rasterize once into a DPR-capped PNG proxy inside 64 MB LRU cache while normal font-embedded blocks stay crisp SVG ([ADR 0044](decisions/0044-phase-a-ui-perf-followme.md)); re-measure at 4× CPU throttle Revised 2026-12-30 ([plan 0004](plans/0004-review-pr8-23-defects.md) A1): the capped PNG made long blocks blurry for everyone; boards now always store the SVG, proxies are on-screen only for SVGs ≥ 1 MB at 2–4× |

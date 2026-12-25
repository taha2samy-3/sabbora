# Sabbora: Status & Remaining Work

Last updated: 2026-12-25

All PRs #1–#7 are merged on `main` (`v0.4.0`, commit `940ad57`), covering Phase 0, Phase 1, Phase 2 (collaboration, sharing, realtime, links, Teams), the 62-tool / 6-prompt MCP server, Helm chart, Excalidraw libraries + Iconify logos, single docked sidebar, comments, and presentation mode.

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
| #8 `feat/v1-phase-a-perf-followme` | Phase A UIs (Cmd+K search, backlinks, history, trash, scoped tokens, folder rules), bitmap proxy cache (BUG-9/10), Follow Me sync | ⏳ Open ([ADR 0044](decisions/0044-phase-a-ui-perf-followme.md)) |

Releases: v0.1.0, v0.2.0, v0.3.0, v0.4.0 (images and Helm chart on GHCR, created with `scripts/release.sh`).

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
- [ ] Mention notifications (in-app, email, Teams), workshop tools (timer, voting, reactions), PDF/PPTX slide exports.
- [ ] Remaining whiteboard improvements: offline IndexedDB queue, dual-pane Doc+Canvas, Layers panel, WCAG 2.1 AA outline, `.drawio` import/export, `/embed/[token]`.
- [ ] OAuth 2.1 for MCP (RFC 9728 / 8414 / 8707) and Shared Space Libraries (`space_libraries`).
- [ ] `apps/worker` (BullMQ server-side rendering, thumbnails, exports), Admin Audit Log UI + SIEM export, OIDC Back-Channel Logout 1.0, SCIM 2.0, P0.10 security review, tools image shrink, air-gapped bundle (P4.8).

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
| Comment notifications | Comments are done (ADR 0043); notifying mentioned people is left | P3.4 |
| Presentation extras | Present mode (ADR 0043) and Follow Me / Spotlight (ADR 0044, PR #8) done | P3.5 |
| Markdown M2, Links L2, Diagrams D2 | Second part of the specs | P3.6 |
| Worker & server-side thumbnails | `apps/worker` with BullMQ | P1.5 (deferred) |
| Enterprise | Multiple IdPs, SCIM, admin console, retention, backup | Phase 4 |
| Air-gapped | Internal TLS, image bundle, and offline CI test | P4.8 |
| Shrink tools image | Currently ~960MB | [ADR 0018](decisions/0018-tools-image.md) |

### Open Bugs
| ID | Issue | Status |
|---|---|---|
| BUG-10 | A large Markdown block (1734×3132) rendered as a gray rectangle instead of its content | Guarded in PR #8: dimensions clamped `<= 2048 px` / `<= 4 MP` + `img.decode()` verification + `1×` DPR retry ([ADR 0044](decisions/0044-phase-a-ui-perf-followme.md)) |
| BUG-9 | Zooming a large Markdown block is sluggish (~280ms per step) | Improved in PR #8: oversized SVGs (`>= 1 MB`, `>= 1.5M px`, or `> 2048 px`) rasterize once into a DPR-capped PNG proxy inside 64 MB LRU cache while normal font-embedded blocks stay crisp SVG ([ADR 0044](decisions/0044-phase-a-ui-perf-followme.md)); re-measure at 4× CPU throttle |

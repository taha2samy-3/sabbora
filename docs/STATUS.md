# Sabbora: Status & Remaining Work

Last updated: 2026-12-17

Phase 0 and Phase 1 are complete, and all of Phase 2's code has been written (P2.1–P2.7). Following that, the MCP server with personal access tokens (P3.7) and the Helm chart (P4.6) were built in PR #3. What remains for Phase 2 is getting PR #2's CI green and testing Teams on a real tenant.

Commit-by-commit details are in [CHANGELOG](CHANGELOG.md), individual tasks in [phases](phases/README.md), and the rationale for every decision in [decisions](decisions/README.md).

## Pull Requests

| PR | Contents | Status |
|---|---|---|
| [#1](https://github.com/taha2samy-3/sabbora/pull/1) `phase-1-editor` | Phase 0 & Phase 1 | ✅ Full CI passing, including e2e |
| [#2](https://github.com/taha2samy-3/sabbora/pull/2) `phase-2-collab` | Phase 2 (stacked on #1) | ⏳ Last run: 36 of 37 e2e passed; the failing test has been fixed |
| #3 `phase-3-mcp` | MCP server, tokens, and Helm chart (stacked on #2) | ⏳ First run |

PR #2:
- **e2e:** The last run to reach e2e was on `327d564`. All realtime tests passed; two sharing tests failed and both have since been fixed.
- **Build:** Subsequent runs failed at build time because `/teams/*` pages were being statically rendered and reading env vars. Fixed in `2785126` and `a44700b`.
- **Not yet run on CI:** e2e tests for links, Teams, drag-and-drop, and the sharing fixes.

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
| MCP server (P3.7) | Personal access tokens on `/account`, and `/api/mcp` with 14 tools (now including `add_explanation`): boards, shapes and bound arrows, edit/delete, Markdown, Mermaid, PlantUML, images, notes, and links. All scoped to the token owner's permissions, with live updates | [ADR 0034](decisions/0034-mcp-and-tokens.md) |
| Helm chart (P4.6) | `deploy/helm/sabbora` with web, realtime, Kroki, optional bundled data stores, Ingress, NetworkPolicy, and auto-generated secrets. Images and chart are published to GHCR on every tag | [ADR 0035](decisions/0035-helm-chart.md) |
| UI/UX (P1.18) | Design system, header and avatar menu, redesigned Share dialog, and board top bar with breadcrumb, save status, and Notes | [ADR 0036](decisions/0036-ui-design-system.md) |
| Dark mode (P1.19) | Light / Dark / System from the avatar menu, synced with Excalidraw's built-in theme toggle | [ADR 0037](decisions/0037-dark-mode.md) |
| Images in Markdown (P1.20) | Board images in Markdown blocks and notes, paste/drop uploads, and MCP `upload_image` returning Markdown | [ADR 0038](decisions/0038-images-in-markdown.md) |
| MCP space and prompts (P3.7) | Bounds, free spots and boxes in answers, placement beside elements, `add_explanation`, and three workflow prompts | [ADR 0039](decisions/0039-mcp-layout-and-prompts.md) |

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

### To finish Phase 2
- [ ] Get PR #2's full CI green and fix any failing e2e tests.
- [ ] Test Teams on a real tenant. Requires HTTPS on `APP_URL` and a user with permission to upload a custom app.
- [ ] Merge PR #1, then PR #2 (retaining `main` as its base).

### MCP & Helm
- [ ] Get PR #3's CI green.
- [ ] Test the Helm chart on a local test cluster (kind or k3d), **not** on the machine's current kube context (`do-fra1-prod`).
- [ ] Cut the first tag (`v0.1.0`) to publish the images and chart to GHCR.
- [ ] Markdown written via MCP currently waits for someone to open the board to render. Can be rendered server-side later with `apps/worker`.
- [ ] OAuth for MCP clients instead of copying personal access tokens.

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
| Version history | Restore older snapshots of a board | P3.3 |
| Comments | Comments, mentions, and email notifications | P3.4 |
| Libraries & templates | Shape libraries, templates, and presentation mode | P3.5 |
| Markdown M2, Links L2, Diagrams D2 | Second part of the specs | P3.6 |
| Worker & server-side thumbnails | `apps/worker` with BullMQ | P1.5 (deferred) |
| Enterprise | Multiple IdPs, SCIM, admin console, retention, backup | Phase 4 |
| Air-gapped | Internal TLS, image bundle, and offline CI test | P4.8 |
| Shrink tools image | Currently ~960MB | [ADR 0018](decisions/0018-tools-image.md) |

### Open Bugs
| ID | Issue | Status |
|---|---|---|
| BUG-10 | A large Markdown block (1734×3132) rendered as a gray rectangle instead of its content | Could not reproduce. Will revisit if it happens again |
| BUG-9 | Zooming a large Markdown block is sluggish (~280ms per step) | Dragging improved. Zoom is still heavy because Excalidraw re-renders the entire SVG |

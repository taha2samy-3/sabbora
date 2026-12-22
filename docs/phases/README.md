# Sabbora: Implementation Phases

Each phase has a demonstrable **goal** at the end (demo) and is broken down into small tasks with IDs.
Status: ⬜ Not started · 🟨 In progress · ✅ Done (with verification) · ⏸️ Deferred

Decisions are recorded in [../decisions/](../decisions/), and specs in [../specs/](../specs/).

---

## Phase 0: Foundation · ✅ Done
**Goal:** `mise run setup && mise run up` brings up the entire stack locally, you can sign in with a Keycloak user (OIDC) and land in your Personal Space, and you can sign in as Root with password + TOTP.

| ID | Task | Status |
|---|---|---|
| P0.1 | Repo + mise (tools + tasks) + pnpm workspaces + Turborepo + Biome + TS config | ✅ |
| P0.2 | `docker-compose.yml`: Postgres, Valkey, Caddy, Keycloak (dev realm), and Mailpit | ✅ (S3 deferred to P1.3, [ADR 0015](../decisions/0015-s3-deferred.md)) |
| P0.3 | `packages/db`: Drizzle schema + migrations | ✅ (Phase 0 tables: users, identities, root_accounts, sessions, spaces, space_members, audit_logs. Groups, shares, and scenes come in their respective phases) |
| P0.4 | `apps/web`: Next.js skeleton + env validation + `/api/health` | ✅ |
| P0.5 | Auth: OIDC login (openid-client) + JIT + Personal Space + sessions + logout | ✅ |
| P0.6 | Root: bootstrap + password (argon2id) + TOTP + `/root/login` | ✅ |
| P0.7 | Dockerfile for web + `migrate` service + running web inside Compose | ✅ (tools image needs shrinking, [ADR 0018](../decisions/0018-tools-image.md)) |
| P0.8 | CI (GitHub Actions): lint, typecheck, test, build, and e2e | ✅ Running on GitHub PRs ([taha2samy-3/sabbora](https://github.com/taha2samy-3/sabbora)) |
| P0.9 | Smoke test e2e: Keycloak login → Personal Space | ✅ `mise run smoke` |
| P0.10 | Auth security review (CSRF, session fixation, OIDC callback rate limit) before Phase 2 | ⬜ |

## Phase 1: Editor MVP · ✅ Done (P1.5 deferred with worker; Teams moved to Phase 2 as P2.7)
**Goal:** Create a board in your Personal Space, draw, autosave, upload images, and write Markdown and Mermaid.

| ID | Task | Status |
|---|---|---|
| P1.1 | Dashboard: boards & folders list, create/rename/delete, and search by name | ✅ |
| P1.2 | Editor page: Excalidraw (client-only) + load/save + debounced autosave | ✅ |
| P1.3 | Files: upload images to MinIO (presigned) + load them in the editor | ✅ SeaweedFS ([ADR 0020](../decisions/0020-seaweedfs-proxied-files.md)) |
| P1.4 | Export/Import (PNG, SVG, and `.excalidraw`) | ✅ (via Excalidraw menu: Open, Save to, Export image) |
| P1.5 | `apps/worker` + BullMQ + thumbnails | ⏸️ Thumbnails moved client-side ([ADR 0021](../decisions/0021-client-side-thumbnails.md)); worker deferred |
| P1.6 | Spike: Markdown → SVG without foreignObject ([spec 00](../specs/00-rich-blocks.md) §4) + ADR | ✅ Custom serializer built ([ADR 0026](../decisions/0026-markdown-blocks.md)) |
| P1.7 | `packages/rich-blocks`: data model, registry, render queue, overlay editor, and hit-test | ✅ Markdown, diagrams, math, and editor in `@sabbora/rich-blocks`. Excalidraw glue stays in `apps/web` ([ADR 0029](../decisions/0029-rich-blocks-package.md)) |
| P1.8 | Markdown M1 ([spec 01](../specs/01-markdown.md)) | ✅ GFM, lossless Plain ↔ Markdown toggle, auto-suggestion, bidi direction, Hand/Clean, editing, reflow, and links. Remainder completed in P1.14 |
| P1.9 | Diagrams D1: Mermaid live + convert to shapes + Math + **PlantUML** (self-hosted Kroki on internal network) ([spec 03](../specs/03-diagrams.md)). Also: ` ```mermaid ` inside any Markdown (block or note) renders as a diagram | ✅ In-browser Mermaid and self-hosted PlantUML (Kroki + Valkey cache) in blocks and notes, Math (MathJax), Mermaid → shapes, drag-and-drop `.mmd`/`.puml`/`.md`, and PlantUML in Generate ([ADR 0028](../decisions/0028-diagrams-in-markdown.md)) |
| P1.10 | Minimap: live miniature overview of the board, click/drag to pan, follows theme, hides in zen mode | ✅ |
| P1.11 | Connection points: snap points on shape edges and line endpoints that arrows bind to and follow ([ADR 0024](../decisions/0024-connection-points.md)) | ✅ |
| P1.12 | Arabic font alongside Excalidraw fonts ([ADR 0025](../decisions/0025-arabic-font.md)) | ✅ |
| P1.13 | **Notes:** Notes button next to the toolbar opens a side panel. Each note is written in Markdown and linked to one or more board elements. Clicking a linked element navigates to it, and each linked element shows a small badge that opens its note. Stored in its own table with board-level permissions: viewers read, editors edit ([ADR 0027](../decisions/0027-board-notes.md)) | ✅ |
| P1.14 | Markdown M1 completion: syntax highlighting (self-hosted Shiki), clickable checkboxes on the board, "Paste as Markdown" prompt, CodeMirror editor, and handwritten Arabic font | ✅ |
| P1.16 | **Notes v2:** Per-note direction (Auto/RTL/LTR), labels, per-note color with board-level level names (e.g. red = Blocker), label/color filtering, and element badges matching the note color | ✅ |
| P1.17 | **Dedicated Markdown tool:** Standalone toolbar button; clicking the board opens a new block to type in immediately instead of choosing Markdown inside the Text tool (BUG-2) | ✅ |
| P1.18 | **UI/UX:** Lightweight design system, header with active page indicator and avatar menu, redesigned Share dialog, board top bar with breadcrumb, save status, and Notes next to Share, and icons replacing emojis | ✅ [ADR 0036](../decisions/0036-ui-design-system.md) |
| P1.19 | **Dark mode:** Light / Dark / System, keeping pages, board top bar, and canvas in sync | ✅ [ADR 0037](../decisions/0037-dark-mode.md) |
| P1.20 | **Images in Markdown:** Board images render in blocks and notes, paste/drop uploads images, and external images show their alt text | ✅ [ADR 0038](../decisions/0038-images-in-markdown.md) |

## Phase 2: Collaboration & Sharing
**Goal:** Two users edit the same board simultaneously, and you can share a board with a person or group with view / comment / edit permissions.

| ID | Task | Status |
|---|---|---|
| P2.1 | `apps/realtime`: Socket.IO + Redis adapter + tickets + reconcile + snapshots | ✅ Saves now merge without 409 ([ADR 0031](../decisions/0031-realtime.md)) |
| P2.2 | Live cursors, presence, and soft locks for Rich Blocks | ✅ Live permission updates included |
| P2.3 | `permissions.ts` + table-driven tests | ✅ `effectiveAccess` in `@sabbora/shared`, loading in `@sabbora/db/access` ([ADR 0030](../decisions/0030-sharing-and-groups.md)) |
| P2.4 | Share dialog (people + groups) + "Shared with me" + share links | ✅ For boards and folders, plus general access and Who has access |
| P2.5 | Local groups + IdP group sync | ✅ Groups page, syncing on every login and refresh |
| P2.6 | Links L1: copy link to element/frame, navigation, `[[...]]`, and `@mentions` | ✅ [ADR 0032](../decisions/0032-links.md) |
| P2.7 | **Microsoft Teams** (formerly P1.15, moved to Phase 2 by request): personal app in sidebar, configurable tab for chats, channels, and meetings (side panel and stage). Popup login (`authentication.authenticate`) followed by partitioned cookie. `frame-ancestors` for Microsoft domains when `TEAMS_ENABLED`. `mise run teams:package` builds manifest + icons + zip. Needs HTTPS and tenant app-upload permission | ✅ [ADR 0033](../decisions/0033-teams.md) (not yet tested on a real tenant) |

## Phase 3: Spaces & Teams
**Goal:** A team works in a Shared Space with inherited permissions, version history, and comments.

| ID | Task | Status |
|---|---|---|
| P3.1 | Shared Spaces + folders + inheritance + group→space mapping | ⬜ |
| P3.2 | "Who has access" + live permission changes | ⬜ |
| P3.3 | Version history | 🟨 checkpoints and restore over MCP ([ADR 0042](../decisions/0042-ai-workspace-delta-saves-cad.md)); no UI yet |
| P3.4 | Comments + mentions + notifications (email via SMTP) | 🟨 comments and mentions done ([ADR 0043](../decisions/0043-comments-and-presentation.md)); notifications left |
| P3.5 | Libraries + templates + presentation mode | 🟨 libraries, logos, templates, sidebar, sticky notes and presentation done ([ADR 0041](../decisions/0041-excalidraw-libraries.md), [ADR 0043](../decisions/0043-comments-and-presentation.md)); "Follow me" left |
| P3.6 | Markdown M2, Links L2, and Diagrams D2 (Kroki) | ⬜ |
| P3.7 | **MCP server + personal access tokens:** AI assistants authenticate with a token to draw, edit, upload images, and write Markdown, Mermaid, PlantUML, and notes | ✅ [ADR 0034](../decisions/0034-mcp-and-tokens.md), [0039](../decisions/0039-mcp-layout-and-prompts.md) |

## Phase 4: Enterprise
**Goal:** A sellable release ready to deploy on customer infrastructure.

| ID | Task | Status |
|---|---|---|
| P4.1 | Multiple IdPs + domain routing + back-channel logout | ⬜ |
| P4.2 | SCIM 2.0 | ⬜ |
| P4.3 | Admin console + audit log UI + policies | ⬜ |
| P4.4 | Retention + ownership transfer + break-glass access | ⬜ |
| P4.5 | Backup/restore + air-gapped bundle + license key | ⬜ |
| P4.6 | Helm chart | ✅ `deploy/helm/sabbora` ([ADR 0035](../decisions/0035-helm-chart.md)), not yet tested on a real cluster |
| P4.7 | Markdown M3, Links L3, and Diagrams D3 | ⬜ |
| P4.8 | Air-gapped: internal TLS certificates in Caddy (no Let's Encrypt), `scripts/bundle.sh` (`docker save`), and offline CI test | ⬜ |

## Phase 5: Extras
AI (summarization, sketch → Mermaid), public API and webhooks, PWA/offline, and graph view.

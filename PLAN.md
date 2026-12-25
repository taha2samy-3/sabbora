# Sabbora Plan: Enterprise Whiteboard Platform (Excalidraw+ Style)

> [!NOTE]
> **Historical Blueprint (`v0.4.0` reality):** This file preserves the original architecture plan.
> What actually shipped differs in several areas: **Next.js 16.5.2** (App Router, no tRPC), **SeaweedFS** instead of MinIO, **`openid-client` + Keycloak** instead of Better Auth, **62 MCP tools / 6 prompts** instead of direct Claude SDK integration, **24 DB tables (`0000`–`0008`)**, and `apps/worker` is deferred to Phase E.
> See [docs/STATUS.md](docs/STATUS.md), [docs/CHANGELOG.md](docs/CHANGELOG.md), and [docs/decisions/](docs/decisions/README.md) for current truth.

> Legal note: `@excalidraw/excalidraw` is MIT-licensed, so we can build on top of it,
> but the "Excalidraw" name and logo are trademarks. Our product must have its own name and brand identity.

**Detailed Specs:** [docs/README.md](docs/README.md) · **Phases:** [docs/phases](docs/phases/README.md) · **Decisions:** [docs/decisions](docs/decisions/README.md)

## 0. Settled Decisions

| Decision | Choice | Spec |
|---|---|---|
| Deployment | **Self-hosted via Docker Compose** (and Helm for Kubernetes later) | [05](docs/specs/05-docker-compose.md) |
| Authentication | **Company IdP via OIDC**, plus a local **Root user** for initial setup and emergencies only | [04](docs/specs/04-auth-idp-spaces.md) |
| Content organization | **Personal Space per user** + **Shared Spaces** for teams | [04](docs/specs/04-auth-idp-spaces.md) §6 |
| Sharing & permissions | Share with **people and Groups** (IdP or Local) with view / comment / edit at space, folder, and board levels, with inheritance | [04](docs/specs/04-auth-idp-spaces.md) §6.2–6.4 |
| Markdown | Full Markdown and GFM inside the board as a "Rich Block", with a per-text option (Plain or Markdown) | [00](docs/specs/00-rich-blocks.md), [01](docs/specs/01-markdown.md) |
| Links | Links to boards, frames, elements, headings, people, and GitHub/Jira, with backlinks | [02](docs/specs/02-links.md) |
| Diagrams | Mermaid, Math, Graphviz, PlantUML, D2, and more (self-hosted Kroki) | [03](docs/specs/03-diagrams.md) |

## 1. Core Decision: Build on Top of Excalidraw

**We will build on top of `@excalidraw/excalidraw` (React component) rather than rewriting the canvas.**

- The editor itself (hand-drawn rendering, shapes, arrows, text, export, undo/redo, libraries) represents years of engineering. Building it from scratch would take 6–12 months on its own.
- The value of an Enterprise edition is not drawing—it is: IdP integration, spaces, groups and permissions, real-time collaboration, Markdown and diagrams, audit logging, and self-hosting.
- The package provides a solid API: `onChange`, `updateScene`, `customData`, `onLinkOpen`, `generateLinkForSelection`, `collaborators`, and `reconcileElements` for merging concurrent edits.
- **No fork:** Markdown and diagrams are implemented as image elements + `customData` ([00-rich-blocks](docs/specs/00-rich-blocks.md)).

Rejected alternative: **tldraw SDK**, because it uses a commercial license requiring a license key for production.

## 2. Tech Stack

| Layer | Choice | Why |
|---|---|---|
| Monorepo | **pnpm + Turborepo** | All apps and packages in one repo |
| Frontend | **Next.js 15 (App Router) + React 19 + TypeScript** | SSR dashboard, client-only editor page |
| UI | **Tailwind CSS + shadcn/ui** | Fast dashboard and admin console development |
| Canvas | **`@excalidraw/excalidraw`** (pinned version) | As explained above |
| API | **Next.js Route Handlers + tRPC** | Type-safe from DB to UI |
| Realtime | **Node.js + Socket.IO + Redis adapter** | Same model as Excalidraw (relay + `reconcileElements`), horizontally scalable |
| Database | **PostgreSQL 17 + Drizzle ORM** | Scenes as `jsonb`; spaces, groups, and shares relational |
| Files | **MinIO** (S3-compatible) | Images, renders, and thumbnails |
| Cache / Queue | **Valkey / Redis** + **BullMQ** | Presence, pub/sub, and background jobs |
| Auth | **OIDC** via **Better Auth** (or `openid-client` after spike) | IdP-first, plus Root with password + TOTP |
| Dev IdP | **Keycloak** (profile in compose) | Local dev IdP, and SAML/LDAP broker if needed |
| Markdown | **unified / remark / rehype** + Shiki + MathJax + CodeMirror 6 | [01](docs/specs/01-markdown.md) |
| Diagrams | **Mermaid**, **@excalidraw/mermaid-to-excalidraw**, **Graphviz wasm**, and **Kroki** | [03](docs/specs/03-diagrams.md) |
| AI | **Claude API** (`claude-sonnet-5-5`) | Text-to-diagram and summarization |
| Reverse proxy | **Caddy** | Automatic TLS or company certificates |
| Licensing | **License key** (offline-verifiable, signed) | Self-hosted; Stripe only if we add SaaS later |
| Observability | **OpenTelemetry → SigNoz** | |
| Deploy | **Docker Compose** (primary) and **Helm** (Phase 4) | [05](docs/specs/05-docker-compose.md) |
| Testing | **Vitest + Playwright** (e2e against the compose stack) | |

### Repository Structure
```
apps/
  web/            # Next.js: dashboard, editor, admin, API, and auth
  realtime/       # Socket.IO collab server
  worker/         # BullMQ: thumbnails, exports, server render, link index, and retention
packages/
  db/             # Drizzle schema + migrations
  shared/         # types, zod schemas, and permissions.ts
  editor/         # wrapper around Excalidraw (collab, autosave, and comments)
  rich-blocks/    # Rich Block core: registry, hit-test, overlay editor, and render queue
  markdown/       # Markdown engine (unified pipeline)
  diagrams/       # Mermaid, Graphviz, Math, and Kroki client
  ui/             # shadcn components
infra/
  caddy/  keycloak/  minio/  postgres/
docs/
  specs/
docker-compose.yml
.env.example
```

## 3. Data Model

Full details for users, identities, groups, spaces, and shares are in [04-auth-idp-spaces](docs/specs/04-auth-idp-spaces.md) §8. Content tables:

```
scene          (id, space_id, collection_id, title, data jsonb, general_access, thumbnail_url,
                created_by, updated_at, deleted_at)
scene_version  (id, scene_id, data jsonb, created_by, created_at)          -- version history
file           (id, scene_id, s3_key, mime, size, created_at)              -- images and renders (fileId)
comment        (id, scene_id, element_id?, x, y, body, author_id, resolved, parent_id)
link           (...)                                                        -- link index, 02-links §6
library        (id, space_id, name, items jsonb)                            -- shared shapes
```

## 4. Realtime Collaboration

1. The web app issues a **short-lived ticket** (60-second JWT), and the client joins `scene:{id}` over Socket.IO.
2. The server verifies permissions (`permissions.ts`): viewers and commenters **cannot send edits**.
3. On any edit → send only the changed elements (diff by `version`).
4. Broadcast to other participants, and each client merges with `reconcileElements`.
5. Cursors, selections, and "who is editing this block" are sent as volatile messages.
6. Snapshot to Postgres every N seconds or when the last user leaves, plus a `scene_version` every hour.
7. Any permission change or user deactivation → Redis event → immediately downgrade to view-only or disconnect.

**Encryption:** TLS + encryption at rest (no E2E), so the server can support search, thumbnails, link indexing, and AI.

## 5. Phases

### Phase 0: Foundation (1–2 weeks)
- Monorepo, CI, and lint.
- **Complete `docker-compose.yml`** (Postgres, Valkey, MinIO, Caddy, Keycloak dev realm) + `.env.example` + `init-env.sh`.
- Initial Drizzle schema + migrate job.
- **Root bootstrap + TOTP** and **OIDC login** (Keycloak) + JIT + **Personal Space**.

### Phase 1: MVP (3–4 weeks)
- Dashboard: Personal Space, folders, create/open/delete/rename boards, and search.
- Editor: Excalidraw + autosave + image uploads to MinIO + thumbnails + export/import.
- **Rich Blocks core** + **Markdown M1** (Plain/Markdown toggle, basic GFM, overlay editor).
- **Diagrams D1** (Mermaid live + convert to shapes, and Math).

### Phase 2: Collaboration & Sharing (3–4 weeks)
- Realtime, live cursors, and presence.
- **Share dialog:** people + groups with view / comment / edit, "Shared with me", and share links.
- **Local groups** + **IdP group sync**.
- **Links L1** (links to elements and frames, navigation, `[[...]]`, and `@mentions`).

### Phase 3: Spaces & Teams (4 weeks)
- **Shared Spaces** and folders with permissions and inheritance, plus IdP group → space mapping.
- "Who has access" and live permission changes in realtime.
- Version history, comments + mentions + notifications, libraries and templates, and presentation mode.
- **Markdown M2**, **Links L2** (backlinks and permissions), and **Diagrams D2** (Kroki, PlantUML, D2, and AI).

### Phase 4: Enterprise (4–6 weeks)
- Multiple IdPs + domain routing, back-channel logout, and **SCIM**.
- Audit logs + export, Admin console (users, groups, spaces, policies), retention, and ownership transfer.
- Backups + restore, air-gapped bundle, license key, and **Helm chart**.
- **Markdown M3**, **Links L3** (GitHub, Jira, Linear, transclusion), and **Diagrams D3**.

### Phase 5: Extras
- More AI (board summarization, sketch → Mermaid), public API and webhooks, Offline / PWA, and Graph view.

**Estimated total:** 4–6 months for a team of 2–3 engineers to reach a sellable enterprise release.

## 6. Risks

| Risk | Mitigation |
|---|---|
| Upstream (Excalidraw) changes API | Pin the version and encapsulate all integration inside `packages/editor` and `packages/rich-blocks` |
| Rendering Markdown to SVG without foreignObject | 1-week spike in Phase 1 ([00](docs/specs/00-rich-blocks.md) §4) |
| Permission complexity (groups + inheritance) | Additive only (no deny), single source of truth in `permissions.ts`, table-driven + property-based tests |
| IdP differences (groups claim, Entra overage) | Standard OIDC + setup guides for major IdPs + e2e tests against Keycloak |
| Very large scenes | Diffs only, images in MinIO, and compression |
| Trademark | Own name and brand identity from day one |

## 7. Open Decisions
1. ~~Product name~~ ✅ **Sabbora** ([ADR 0001](docs/decisions/0001-product-name.md))
2. ~~Better Auth vs openid-client~~ ✅ `openid-client` ([ADR 0009](docs/decisions/0009-auth-library.md))
3. ~~Can members create Shared Spaces and Groups?~~ ✅ Yes, and admins can restrict it ([ADR 0019](docs/decisions/0019-members-create-spaces-groups.md))
4. Which IdP to test with the first real customer (Entra ID? Keycloak? Google?)

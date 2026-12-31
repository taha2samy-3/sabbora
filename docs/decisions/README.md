# Decision Log (ADRs)

Every significant decision is recorded here in its own file: `NNNN-short-title.md`.
Decisions are never deleted. If a decision changes, we create a new ADR and mark the old one **Superseded by NNNN**.

**Template:** [0000-template.md](0000-template.md)

| # | Decision | Status | Date |
|---|---|---|---|
| [0001](0001-product-name.md) | Product name: Sabbora | Accepted | 2026-12-16 |
| [0002](0002-build-on-excalidraw.md) | Build on `@excalidraw/excalidraw` without forking | Accepted | 2026-12-16 |
| [0003](0003-oidc-only-auth.md) | OIDC-only auth + local Root user | Accepted | 2026-12-16 |
| [0004](0004-self-hosted-docker-compose.md) | Self-hosted, with Docker Compose as the primary deployment method | Accepted | 2026-12-16 |
| [0005](0005-rich-blocks-as-images.md) | Markdown and diagrams as image elements + customData | Accepted | 2026-12-16 |
| [0006](0006-additive-permissions.md) | Additive-only permissions (no deny) | Accepted | 2026-12-16 |
| [0007](0007-mise.md) | mise for managing tools and tasks | Accepted | 2026-12-16 |
| [0008](0008-toolchain-versions.md) | Node 24, pnpm 12, TypeScript 6, and Next.js 16 | Accepted | 2026-12-16 |
| [0009](0009-auth-library.md) | `openid-client` + our own sessions (not Better Auth) | Accepted | 2026-12-16 |
| [0010](0010-biome.md) | Biome for linting and formatting | Accepted | 2026-12-16 |
| [0011](0011-drizzle-postgres-js.md) | Drizzle ORM + postgres.js | Accepted | 2026-12-16 |
| [0012](0012-dev-networking.md) | Single hostname `sabbora.localhost` via Caddy in dev | Accepted | 2026-12-16 |
| [0013](0013-ids.md) | IDs: prefixed random strings (`usr_...`) | Accepted | 2026-12-16 |
| [0014](0014-sessions-in-postgres.md) | Sessions in Postgres, cookie holds only a random token | Accepted | 2026-12-16 |
| [0015](0015-s3-deferred.md) | Defer S3 to Phase 1 and re-evaluate MinIO | Superseded by 0020 | 2026-12-16 |
| [0016](0016-ts-source-packages.md) | Packages as TS source executed directly by Node 24 | Accepted | 2026-12-16 |
| [0017](0017-keycloak-dev-mode.md) | Keycloak dev: `start-dev` + realm import + `offline_access` | Accepted | 2026-12-16 |
| [0018](0018-tools-image.md) | Separate image for migrations and CLI | Accepted | 2026-12-16 |
| [0019](0019-members-create-spaces-groups.md) | Members can create Shared Spaces and Local Groups | Accepted | 2026-12-16 |
| [0020](0020-seaweedfs-proxied-files.md) | SeaweedFS for S3, with files proxied through the app | Accepted | 2026-12-16 |
| [0021](0021-client-side-thumbnails.md) | Thumbnails generated in the editor in Phase 1 | Accepted | 2026-12-16 |
| [0022](0022-self-hosted-editor-assets.md) | Excalidraw assets served by the app (no CDN) | Accepted | 2026-12-16 |
| [0023](0023-image-upload-validation.md) | Image validation: true file type and safe SVG (reject, don't sanitize) | Accepted | 2026-12-16 |
| [0024](0024-connection-points.md) | Connection points as a layer on top of Excalidraw (customData), not a fork | Accepted | 2026-12-16 |
| [0025](0025-arabic-font.md) | Self-hosted Arabic font wired into Excalidraw fonts | Accepted | 2026-12-16 |
| [0026](0026-markdown-blocks.md) | Markdown blocks: SVG from browser layout, source in customData | Accepted | 2026-12-16 |
| [0027](0027-board-notes.md) | Board notes: dedicated table and links to board elements | Accepted | 2026-12-16 |
| [0028](0028-diagrams-in-markdown.md) | Diagrams in Markdown: Mermaid in the browser and PlantUML on our Kroki | Accepted | 2026-12-16 |
| [0029](0029-rich-blocks-package.md) | Markdown and diagram code in `packages/rich-blocks` | Accepted | 2026-12-16 |
| [0030](0030-sharing-and-groups.md) | Sharing and groups: single `effective()` function, and share links become shares | Accepted | 2026-12-16 |
| [0031](0031-realtime.md) | Realtime: Socket.IO relays edits only, and saves perform a merge | Accepted | 2026-12-16 |
| [0032](0032-links.md) | Links: `/s/<id>?el=` is the sole format, and `[[`/`@` insert standard Markdown links | Accepted | 2026-12-16 |
| [0033](0033-teams.md) | Microsoft Teams: tab inside an iframe, login via popup followed by a partitioned cookie | Accepted | 2026-12-16 |
| [0034](0034-mcp-and-tokens.md) | MCP server and personal access tokens | Accepted | 2026-12-17 |
| [0035](0035-helm-chart.md) | Helm chart | Accepted | 2026-12-17 |
| [0036](0036-ui-design-system.md) | Small design system (`ui.tsx`), page layouts, Share dialog, and board bar | Accepted | 2026-12-17 |
| [0037](0037-dark-mode.md) | Dark mode: one setting per browser, colors flipped via tokens, Excalidraw follows | Accepted | 2026-12-17 |
| [0038](0038-images-in-markdown.md) | Images in Markdown: board images only, embedded in SVG as data URLs | Accepted | 2026-12-17 |
| [0039](0039-mcp-layout-and-prompts.md) | MCP knows the board's space (boxes, bounds, placement beside) and ships drawing workflows as prompts | Accepted | 2026-12-17 |
| [0040](0040-review-fixes-token-scope-and-saves.md) | Hardening after the AI workspace release: token scope everywhere, safe uploads, saves that keep z-order and appState, shared AI pause and MCP rate limit | Accepted | 2026-12-22 |
| [0041](0041-excalidraw-libraries.md) | Excalidraw libraries on the server (synced with the editor, installed by the server from the catalog or allowed hosts) and MCP library tools | Accepted | 2026-12-22 |
| [0042](0042-ai-workspace-delta-saves-cad.md) | AI workspace (recorded after the fact for PR #3/#4): folders and rules, delta saves, CAD tools, checkpoints, search, SVG, AI queue, realtime catch-up | Accepted | 2026-12-21 |
| [0043](0043-comments-and-presentation.md) | Board comments (threads, replies, mentions, resolve, live) and presentation from frames; MCP tools for both | Accepted | 2026-12-22 |
| [0044](0044-phase-a-ui-perf-followme.md) | Phase A UIs (Cmd+K search, backlinks, history, trash, scoped tokens, folder rules), bitmap proxy cache (BUG-9/10), and Follow Me sync | Accepted | 2026-12-25 |
| [0045](0045-docs-canvas-book-mode.md) | Unified Docs, Properties, Bases & Book Mode on `scenes` (CodeMirror 6 + HTML DOM + transclusion + Arabic search normalization) | Accepted | 2026-12-25 |
| [0046](0046-perf-ci-flamegraph-sharding.md) | Bases, Dual-Layer Graph, Book Mode, 69 MCP tools, 4-shard Compose E2E, and CI Performance Flamegraph PR reporter | Accepted | 2026-12-25 |
| [0047](0047-phase4a-perf-split-templates-notifications.md) | Phase 4A: `layoutGraph` typed-array optimization, Split View (`Doc \| Canvas`), Templates, Bookmarks, Foldable Headings & Mention Notifications (`0010`) | Accepted | 2026-12-25 |
| [0048](0048-phase4b-workshop-embeds-offline-drawio-layers.md) | Phase 4B: Workshop, Embeds, Layers, `.drawio`, zero-dep PPTX Slides & Offline IndexedDB Queue (`0011`) | Accepted | 2026-12-25 |
| [0049](0049-phase5-pdf-rag-clipper-review.md) | Phase 5: PDF++ Library, Smart Connections (no-`pgvector` fallback), Web Clipper & SM-2 Review (`0012`) | Accepted | 2026-12-25 |
| [0050](0050-phase6-git-enterprise-security-hardening.md) | Phase 6: Living Git Sync, OAuth 2.1 Discovery, Space Libraries, Admin Audit/SIEM, Back-Channel Logout, SCIM 2.0, Mailpit SMTP & P0.10 Hardening (`0013`) | Accepted | 2026-12-25 |
| [0051](0051-review-fixes-pr8-23.md) | Fixes from the PR #8–#23 review: embeds opt-in, token scope, back-channel logout, sharp Markdown blocks, folder Trash batches, integrity fixes | Accepted | 2026-12-30 |
| [0052](0052-graph-forces-search-trigram.md) | Interactive `/graph` (drag nodes, force simulation, Obsidian-style Filters/Groups/Display/Forces panel) and indexed search (`pg_trgm` + `sab_search_norm`, `0014`) | Accepted | 2026-12-31 |
| [0053](0053-notifications-ranking-graph-actions-thumbnails.md) | Reply/edit comment notifications, relevance-ranked search, graph node menu + New linked note, slim `@sabbora/tools` image (1.89 GB → 276 MB), server-rendered SVG thumbnails, kcadm repair for the IdP e2e flake | Accepted | 2026-12-31 |

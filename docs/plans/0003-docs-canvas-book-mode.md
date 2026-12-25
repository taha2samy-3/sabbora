# Sabbora v2 Complete Plan: Engineering Docs + Canvas + Book Mode + Obsidian Power Features

> **Date:** 2026-12-25 · **Baseline:** `main` @ `7d65e13` (PR #8 merged)
> **ADR:** [0045-docs-canvas-book-mode.md](../decisions/0045-docs-canvas-book-mode.md) · **Prior Roadmap:** [0002-v1-master-roadmap.md](0002-v1-master-roadmap.md)

## Vision
Evolve Sabbora from a standalone whiteboard into an **AI-Native Engineering Docs + Canvas Workspace** uniting:
- **AFFiNE:** Docs ↔ Canvas duality inside the same space.
- **Eraser.io:** Markdown-first Docs-as-Code + Git/PR diagram sync.
- **Obsidian (2025–2026):** Plain Markdown + YAML `properties`, **Bases** (`Table | Cards | Kanban`), **Graph + Local Graph**, Nested Tags, Diacritics-Insensitive Arabic Search, Unlinked Mentions, Transclusion (`![[board:...]]`, `![[doc#Heading]]`, `^block`), Templates, Bookmarks/Workspaces, PDF++ deep-link annotations, Smart Connections (`pgvector`), Web Clipper, Foldable Headings, and optional `#review` flashcards.
- **BookStack / mdBook / Fumadocs:** Ordered Book/Guide mode with ToC scroll-spy, Prev/Next, `SUMMARY.md` export, and true **Arabic RTL PDF** via headless Chromium `@media print`.
- **Sabbora's Moat:** Self-hosted (Docker/Helm/Air-gapped) · Arabic/RTL-first · Diagrams-as-Code (Mermaid/PlantUML/Math/Shiki) · 62+ MCP tools.

---

## Core Architecture Decisions
1. **Single Unified Table (`scenes`):** Add `kind` (`'board' | 'doc'`), `doc_md`, `sort_order`, and `properties` (`jsonb`) to `scenes`, plus `view_mode` (`'grid' | 'book' | 'table' | 'cards' | 'kanban'`) to `collections`. Every existing subsystem (`effectiveAccess`, sharing, groups, trash, `scene_versions`, `scene_search_index`, `scene_links`, comments, scoped tokens, `Cmd+K`, audit logs) works on Docs from Day 1.
2. **Markdown-First Editor:** Build on existing **CodeMirror 6** (`@sabbora/rich-blocks/editor`) + **Live HTML DOM Preview** (`Edit | Split | Read`) + `/` slash command menu (`@codemirror/autocomplete`). 100% lossless for Git, Arabic RTL/BiDi, and MCP. Optional Tiptap WYSIWYG mode can be layered later if non-technical teams ask for it.
3. **Real Scrollable HTML DOM for Docs:** Zero SVG font clipping, zero zoom stutter, zero `2048 px` caps. Boards remain `@excalidraw/excalidraw` with our `render-proxy.ts` guard.
4. **Explicitly Out of Scope:** No full Notion relational DB engine (rollups/cross-table joins), no arbitrary third-party JS plugin sandbox (use MCP + webhooks instead), no standalone Calendar/Email client.

---

## Unified Phase Roadmap & Migrations

| Phase | Deliverables | Migration |
|---|---|---|
| **Phase 1 — Docs Foundation** *(this milestone, PR #9)* | `scenes.kind/doc_md/sort_order/properties`, `collections.view_mode`, `doc-core.ts` (Arabic normalizer, YAML frontmatter, transclusions, headings, inline tags, section patch), `/d/[sceneId]` (`Edit \| Split \| Read`, CodeMirror 6, `/` slash menu, Properties bar, `BoardEmbedCard`, auto-ToC), smart redirect from `/s/[id]`, `GET/PUT /api/docs/[sceneId]`, `GET /api/docs/[sceneId]/embed/[targetId]`, **New doc** button, Doc cards + property badges on `/spaces/[spaceId]`, Arabic-normalized `Cmd+K` search & transclusion backlinks. | `0009_docs_and_books.sql` |
| **Phase 2 — Bases, Graph, Book Mode & Split View** | Folder view switcher **`Grid \| Book \| Table \| Cards \| Kanban`** (Bases over `properties`: inline cell edit, sort/filter, Kanban drag changes `status`), **Dual-Layer Knowledge Graph** (**Local Graph** depth 1–2 inside sidebar for daily context + separate **`/graph` observatory page** with Orphan & Tag filters so global graph never becomes an unusable hairball), **Unlinked Mentions** + 1-click link inside Backlinks, **Nested Tags** browser (`tag:keycloak/bff`), **Split View (`Doc \| Canvas`)** beside open Excalidraw boards, **Book Mode** 3-column layout (ordered chapters, drag-reorder `sort_order`, Prev/Next, scroll-spy ToC), `.zip` + `SUMMARY.md` export, headless Chromium Arabic RTL PDF route (`/books/[collectionId]/print` + `@media print`). | None (uses `0009`) |
| **Phase 3 — MCP Doc & Book Authoring** | 7 new MCP tools (**69 total**): `create_doc`, `get_doc`, `update_doc` (full or heading patch), `embed_board_in_doc`, `list_book_chapters`, `reorder_book_chapters`, `export_book_markdown`, plus `write_technical_book` prompt. Property-aware filtering (`status`, `tag`) in MCP `list_boards`. | None |
| **Phase 4 — Templates, Bookmarks, Outliner & Remaining v1 Board Items** | RFC/ADR/Postmortem/Runbook/Chapter templates populating `properties`, user bookmarks & saved Split-Pane workspaces, foldable headings in Docs, plus from `plan 0002`: Mention Notifications (`0010`), Workshop Tools (timer/voting/reactions, `0011`), PDF/PPTX slide exports, Offline IndexedDB queue, Layers panel, WCAG 2.1 AA outline, `.drawio` import/export, `/embed/[token]`. | `0010_notifications.sql`, `0011_workshop_and_embeds.sql` |
| **Phase 5 — Engineering Power-Ups (PDF++, Semantic RAG, Clipper, Review)** | **PDF++**: upload reference PDFs to SeaweedFS, highlight passages, insert `[p.297](/pdf/xxx#page=297)`. **Smart Connections**: optional `pgvector` embeddings (Ollama or OpenAI-compatible) for related Docs/Boards & MCP semantic search. **Web Clipper**: `POST /api/clip` (scoped PAT) + lightweight browser extension. **Spaced Repetition (`#review`)**: optional flashcard review queue over technical Book folders. | `0012_pdfs_and_embeddings.sql` |
| **Phase 6 — Living Git Sync & Enterprise Hardening** | GitHub/GitLab webhook (`POST /api/webhooks/git/[bindingId]`, HMAC SHA-256), frontmatter `sabbora_id` + `<!-- sabbora:managed:start/end -->` markers, push-as-PR + diagram PR comment bot. **OAuth 2.1 for MCP** (RFC 9728/8414/8707), **Shared Space Libraries**, **`apps/worker`** (BullMQ + Playwright Chromium PDF/render/thumbnails), **Admin Audit Log UI + SIEM**, **OIDC Back-Channel Logout 1.0**, **SCIM 2.0**, P0.10 security audit, `tools` image shrink, `kind`/`k3d` Helm validation, Air-gapped bundle (`P4.8`). | `0013_git_and_enterprise.sql` |

---

## Security & Quality Guardrails
- **XSS prevention in Docs:** Every Markdown render passes `rehype-sanitize`; Mermaid/PlantUML render as sanitized SVGs/`<img>`.
- **Permission checks on transclusions:** `![[board:...]]` / `![[doc#...]]` always checks `sceneForUser`; unauthorized viewers see a safe *"No access"* card with zero metadata leak.
- **Arabic BiDi:** `dir="auto"` per block; `dir="ltr"` + `unicode-bidi: isolate` on `<code>`, `<pre>`, MathJax, and URLs; `normalizeArabic()` strips tashkeel/tatweel and folds `أ/إ/آ→ا`, `ة→ه`, `ى→ي`.
- **Optimistic concurrency:** `PUT /api/docs/[sceneId]` checks `expectedVersion`, returns `409` on conflict, writes `scene_versions` backup on major overwrites, and notifies open viewers via `board-event`.

## Verification Checklist
- **Unit (Vitest):** `normalizeArabic`, `parseFrontmatter`/`serializeFrontmatter`, `extractTransclusions`, `extractHeadings`, `extractInlineTags`, `patchDocSection`, `search-index` doc indexing.
- **E2E (Playwright in CI Compose):** Create Doc → Arabic RTL + code + Mermaid + `![[board:...]]` embed → zero clipping → `Cmd+K` matches Arabic without tashkeel/hamza → Backlinks show Doc on target Board → unauthorized user sees *"No access"* embed card.

# 0045: Unified Docs, Properties, Bases & Book Mode on `scenes`

- **Status:** Accepted
- **Date:** 2026-12-25
- **Plan:** [plan 0003](../plans/0003-docs-canvas-book-mode.md)

## Context
- Long technical prose (RFCs, ADRs, runbooks, Arabic engineering guides) does not fit comfortably inside fixed-size SVG blocks on an infinite canvas.
- Pure standalone whiteboards tend to decay into unsearchable "diagram graveyards"; modern tools (AFFiNE, Eraser.io, Obsidian Bases/Canvas, BookStack/Fumadocs) unite Markdown Docs, structured Properties/Bases, and visual canvases.
- Replacing `@excalidraw/excalidraw` with a custom CRDT block tree (BlockSuite/Y.js) would break [ADR 0002](0002-build-on-excalidraw.md) and duplicate months of work.

## Decision
- Extend the existing `scenes` table (migration `0009_docs_and_books.sql`) instead of creating a parallel `documents` table:
  - `kind`: `'board' | 'doc'` (default `'board'`).
  - `doc_md`: lossless Markdown source of truth when `kind = 'doc'`.
  - `sort_order`: integer ordering for Book Mode chapters.
  - `properties`: `jsonb` object synced with YAML frontmatter (`status`, `tags`, `owner`, `service`, `aliases`, …) powering future Obsidian-style **Bases** (`Table | Cards | Kanban`).
- Extend `collections` with `view_mode`: `'grid' | 'book' | 'table' | 'cards' | 'kanban'` (default `'grid'`).
- Use existing **CodeMirror 6** (`@sabbora/rich-blocks/editor`) + **Live HTML DOM preview** (`Edit | Split | Read`) + `/` slash commands so Arabic RTL/BiDi and Markdown stay 100% lossless for Git and MCP.
- Support Obsidian-style transclusion (`![[board:id]]`, `![[board:id#frame=Name]]`, `![[doc:id#Heading]]`, `![[doc:id#^block]]`), checked via `sceneForUser` before revealing any target data.
- Normalize Arabic tashkeel/hamza/ya/ta-marbuta and Latin accents during indexing/search queries (`doc-core.ts`).

## Consequences
- All existing permission rules, sharing, groups, Trash, Version History, `scene_search_index`, `scene_links`/Backlinks, Comments, Scoped Tokens, `Cmd+K` search, and audit logs apply to Docs immediately with zero duplicate tables.
- `/s/[sceneId]` redirects Docs seamlessly to `/d/[sceneId]` so old or shared links keep working.
- Existing boards stay untouched (`kind = 'board'`, `properties = {}`).

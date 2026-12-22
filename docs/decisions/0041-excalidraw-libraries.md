# 0041: Excalidraw libraries on the server, usable over MCP

- **Status:** Accepted
- **Date:** 2026-12-22
- **Phase:** P3.5 (libraries) and P3.7 (MCP)

## Context
- The editor's Library panel had no persistence: items were lost on reload and never followed a person to another browser.
- The AI could not use libraries at all. When asked for a Kubernetes or queue diagram it drew plain boxes, even though good icon libraries exist in the public catalog (libraries.excalidraw.com).

## Decision
- **One library per person, on the server:** the `user_libraries` table (migration 0007) holds the Excalidraw `LibraryItem[]`, plus the libraries they were installed from (`sources`) and a version.
- **Editor sync** (`library-sync.ts`):
  - The library is loaded when the editor opens and saved 800 ms after a change.
  - Changes from the AI or other tabs are picked up on focus and every 20 s (`?since=<version>`).
- **Merging saves:**
  - A save carries the ids the tab loaded (`baseIds`), and the server computes `server − (base − local)`, with local items upserted.
  - So a tab that loaded earlier never drops items the AI added meanwhile.
  - Every change runs under a row lock (`SELECT … FOR UPDATE`).
- **Installing, always done by the server:**
  - From the catalog (`LIBRARY_CATALOG_URL`, default `https://libraries.excalidraw.com`; empty = off for air-gapped installs, or point it at an internal mirror), or from an https URL on `LIBRARY_ALLOWED_HOSTS`.
  - Downloads use https only (http only for `*.localhost`), no redirects, a 15 s timeout, and a 5 MB cap checked while streaming.
  - The catalog index is cached for an hour.
  - The catalog's "Add to Excalidraw" button returns to the board with `#addLibrary=<url>`, and the editor hands that URL to `/api/library/install`. The browser never fetches third-party files, so CSP and privacy are unchanged.
- **What a library may hold:**
  - Only rectangles, ellipses, diamonds, arrows, lines, freedraw, text and frames. Images, embeds and unknown types are dropped.
  - Links that aren't `http(s):`, `mailto:` or relative are cleared.
  - Limits: at most 2,000 items, 2,000 elements per item, and 5 MB per library.
- **MCP tools** (`library-tools.ts`):
  - `list_library` searches by name, text and source.
  - `search_library_catalog` searches by name, item names, description and authors.
  - `install_library`.
  - `remove_library_items`, by ids or by a whole installed library.
  - `add_to_library` saves board elements as an item, with their labels.
  - `place_library_items`:
    - Places items at x/y, beside an element or an earlier placement, or in the next free spot.
    - Optional `width`/`scale` and a caption.
    - Each copy is grouped and answers `anchor_id` (its biggest shape) for `add_shapes` arrows (`from_id`/`to_id`).
  - Read tools work with read tokens; the others need write. The library is personal, so token board/space limits don't apply to it, but placing on a board still goes through `openBoard` and its limits.

## Icons and logos (added with the k8s demo)
- **The problem:** libraries don't name everything. The catalog has no named RabbitMQ or PostgreSQL items, and some library files have no item names at all.
- **The source:** the server can search an Iconify API (`ICON_SOURCE_URL`, default `https://api.iconify.design`; empty = off, or a self-hosted Iconify):
  - It covers 200,000+ icons, including official tech logos, with each set's license (mostly CC0 or MIT).
  - Downloads use no redirects, a 15 s timeout and a 512 KB cap per SVG.
  - Every SVG goes through the usual board image checks (`storeImage`: SVG sanitizer, sniffed type) before it becomes a board file.
- **MCP tools:**
  - `search_icons` ranks colored logo sets first (`logos:`, `devicon:`, `skill-icons:`), the plain mark before the wordmark (`x-icon` before `x` in `logos:`), and exact names first.
  - `place_icons` places them like `place_library_items`: x/y, `at`, a size and a caption, grouped, returning `anchor_id`.
- **Arrow text:** `add_shapes` arrows take `text`. It is bound to the arrow (it moves with it) and ordered after the arrow, as Excalidraw's index rules require.
- **The order the AI follows** (server instructions, plus the `draw_architecture` and new `draw_with_icons` prompts):
  1. A library item whose name matches.
  2. A catalog library that names it.
  3. An official logo from `search_icons`.
  4. A plain labelled shape.

  The answer says which pictures came from where.
- **Sizes of rotated elements:** an item's size now takes `angle` into account, for shapes and for lines rotated around the middle of their points. Without that, a logo with tilted ellipses (React) measured too small and its caption landed on it.

## Alternatives
- **`useHandleLibrary` with a persistence adapter:** it downloads `#addLibrary` URLs in the browser, which breaks air-gapped installs and the CSP. Handling the hash ourselves keeps the download on the server.
- **Shared team libraries:** useful later (a `space_libraries` table with the same shape). Personal libraries come first.
- **A realtime push of library changes:** the per-board socket doesn't reach a person's other boards. A cheap version check on focus and every 20 s is enough for a panel people open now and then.

## Consequences
- Libraries survive reloads, follow the person, and are part of what the AI can draw with.
- Settings: `LIBRARY_CATALOG_URL`, `LIBRARY_ALLOWED_HOSTS` and `ICON_SOURCE_URL` (Helm: `policy.libraryCatalogUrl`, `policy.libraryAllowedHosts`, `policy.iconSourceUrl`).
- Library search inside the editor and a single sidebar like the original Excalidraw: see [plan 0001](../plans/0001-sidebar-like-excalidraw.md).
- Tests: `library-core.test.ts` (parsing, safety, merging, search, cloning, scaling, rotation), `icons-core.test.ts` (ranking, names) and the "libraries over MCP" e2e test.

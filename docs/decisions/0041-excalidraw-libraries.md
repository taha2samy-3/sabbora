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

## Alternatives
- **`useHandleLibrary` with a persistence adapter:** it downloads `#addLibrary` URLs in the browser, which breaks air-gapped installs and the CSP. Handling the hash ourselves keeps the download on the server.
- **Shared team libraries:** useful later (a `space_libraries` table with the same shape). Personal libraries come first.
- **A realtime push of library changes:** the per-board socket doesn't reach a person's other boards. A cheap version check on focus and every 20 s is enough for a panel people open now and then.

## Consequences
- Libraries survive reloads, follow the person, and are part of what the AI can draw with.
- Settings: `LIBRARY_CATALOG_URL` and `LIBRARY_ALLOWED_HOSTS` (Helm: `policy.libraryCatalogUrl`, `policy.libraryAllowedHosts`).
- Tests: `library-core.test.ts` (parsing, safety, merging, search, cloning, scaling) and the "libraries over MCP" e2e test.

# 0032: Links: `/s/<id>?el=` as the sole format, and `[[`/`@` insert standard Markdown links

- **Status:** Accepted
- **Date:** 2026-12-16
- **Spec:** [02-links](../specs/02-links.md), [phases](../phases/README.md) P2.6

## Context
Users need to share links to specific elements on a board, link boards to one another, and mention people inline.
Excalidraw has "Copy link to object", but it generates its own format (`?element=`) and handles navigation itself.

## Decision
- **Single link format:** `/s/<sceneId>?el=<elementId>`. This is what `generateLinkForSelection` produces and what the page reads.
  - The page passes `?el=` to the editor. Once the board loads, it scrolls to and selects the element, pulsing a highlight ring around it for 1.4 seconds.
  - If the user is not signed in, `returnTo` preserves `?el=`.
  - The older `#el=` format (same-board links, [ADR 0027](0027-board-notes.md)) continues to work.
- **Opening links:** `onLinkOpen` and Markdown hotspots use `parseBoardLink`, which only accepts same-origin links in this format.
  - Same board: scrolls to the element.
  - Another board: navigates to it within the app.
  - Ctrl/Shift+click lets the browser open a new tab.
- **`[[` and `@` in the Markdown editor:** CodeMirror autocomplete. Selecting an item inserts a standard Markdown link: `[Title](/s/scn_…)` and `[@Name](/u/usr_…)`.
  - **No render-time resolution.** The link keeps working if the board is renamed, and the Markdown stays valid outside Sabbora.
  - `[[Name]]` typed without selecting from the menu remains plain text.
- **Search (`/api/search/targets`):**
  - Boards: fetches the 40 most recent boards whose title matches the query, runs each through full `sceneAccess` checks ([ADR 0030](0030-sharing-and-groups.md)), and returns the first 8 the user can access—so no board title leaks to unauthorized users.
  - People: active users. Guests appear only when `ALLOW_SHARE_WITH_GUESTS` is enabled.
- **`/u/<id>`:** a lightweight profile page showing the person's name, email, and shared groups.
- `packages/rich-blocks` knows nothing about boards. The editor accepts a `complete` prop, and the app supplies the search implementation.

## Alternatives
- **Resolve `[[Name]]` at render time:** if two boards share a name, or a board is renamed, or the reader lacks access, the link breaks or changes meaning. It would also require an API call on every render.
- **Excalidraw's format (`?element=`):** would leave us maintaining two formats for the same feature.

## Consequences
- A board's title inside a link can become stale after a rename. The ID determines the target, so the link itself never breaks.
- If many boards match a query and the user lacks access to most of them, fewer than 8 results may be returned even if more accessible matches exist. This is acceptable for autocomplete.

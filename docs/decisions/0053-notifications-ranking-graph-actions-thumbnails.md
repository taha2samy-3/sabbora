# 0053: Reply notifications, ranked search, graph node actions, slim tools image, server thumbnails

- **Status:** Accepted
- **Date:** 2026-12-31
- **Supersedes:** the "needs optimization" note in [ADR 0018](0018-tools-image.md)

## Context

Five small gaps were left after [ADR 0052](0052-graph-forces-search-trigram.md):

1. **Comments.** People @-mentioned when a comment is created or replied to were already notified ([ADR 0043](0043-comments-and-presentation.md)). Two cases were not covered:
   - Someone who wrote in a thread never heard about later replies.
   - Adding a mention by editing a comment notified nobody.
2. **Search order.** Results came back sorted by `(scene_id, item_key)`. That order is stable but has nothing to do with relevance: an exact title match could appear on page 3.
3. **Graph.** A node could only be opened. It had no menu, and you could not start a new linked note or see one node's neighbourhood from `/graph`.
4. **Tools image.** The `tools` image (migrations and CLI) installed every `web` dependency, including `next`. It measured **1.89 GB**.
5. **Thumbnails.** Only the editor makes thumbnails ([ADR 0021](0021-client-side-thumbnails.md)). Boards changed through MCP tools or a version restore kept an out-of-date picture, or had none.

## Decisions

### 1. Reply and edit notifications

`lib/comments.ts`:

- **Replies.** `reply()` notifies everyone who has written in the thread with kind `comment_reply` ("Replied in a thread you're in").
  - The new pure helper `replyRecipients()` removes the replier and anyone already notified as mentioned, so nobody gets two notifications.
- **Edits.** `editComment()` notifies only the mentions the edit adds (`newMentionsOnEdit()`). Saving the same mentions again sends nothing.

Delivery still goes through `emitNotifications`. That function checks each recipient's access to the board, so someone who lost access is not notified.

### 2. Relevance ranking with a keyset cursor

Search hits now get a score in SQL:

| Part | Index rows | Comments |
|---|---|---|
| Exact match of the whole text | +3 | +3 |
| Source kind | title +1.5, doc body +0.25 | none |
| `ts_rank` (simple config) | yes | yes |
| `word_similarity(norm(q), sab_search_norm(text))` | yes | yes |

- **Rounding.** The score is rounded to `numeric(…, 6)`. The value then survives the trip to JS and back exactly, so it can be part of the cursor.
- **Cursor.** The cursor becomes `(score, scene_id, item_key)` for index rows and `(score, id)` for comments. Rows are ordered `score DESC` and then by the old key, so paging stays complete and never repeats a row.
- **Merging.** Each source fetches a full page. `rankHits()`, a pure function, merges both lists by score; when scores tie, it keeps the order each source returned.
- **Verified** on a scratch Postgres with 453 rows: the title match comes first, then the exact comment, then text matches. Every row appeared exactly once across all pages.

### 3. Graph node actions and "New linked note"

- **Menu.** Right-click a node, or press the ContextMenu key or Shift+F10 on a focused node, to open the menu. It is `graph-node-menu.tsx`: `role=menu`, the arrow keys move between items, and Escape, Tab or a click outside closes it.
- **Note items:**
  - Open
  - Open in new tab
  - Show local graph
  - New linked note
- **Tag items:** "Show only #tag".
- **Local graph.** This mode uses the existing `/api/graph?focus=&depth=`. A banner shows the note's title, 1-hop and 2-hop buttons, and "Exit local graph".
- **New linked note.** `POST /api/docs` accepts `linkTo`:
  - The caller must be able to open that note, otherwise 404.
  - The new doc's body ends with `Linked from [title](/s/<id>)`.
  - The doc is reindexed straight away, so the new edge is in the graph immediately.

### 4. A dedicated `@sabbora/tools` package

`packages/tools/package.json` lists only what `migrate.ts` and `cli.ts` import:

- `@sabbora/db`
- `@sabbora/shared`
- `@node-rs/argon2`
- `otpauth`
- `zod`

The Dockerfile works in two stages:

1. **`tools-deps`** runs `pnpm install --prod --filter "@sabbora/tools..." --config.node-linker=hoisted`.
2. **`tools`** copies that `node_modules` and only the sources into a clean `node:24-alpine`.

A build-time `node -e "await import(...)"` loads the migrator, the DB client, `root.ts` and `env.ts`. If a dependency goes missing, the build fails instead of the deploy.

**Result: 1.89 GB → 276 MB.** On a scratch Postgres, `migrate` applied all 15 migrations and `cli.ts root:reset` printed the setup link.

### 5. Server-rendered SVG thumbnails

**Renderer.** `lib/thumbnail-svg.ts` is a pure, dependency-free renderer that turns live elements into a schematic SVG fitted to 480×300. It draws:

- rectangles, frames and embeds
- ellipses and diamonds
- lines, arrows (open or filled heads) and freehand strokes
- multi-line text, with alignment and rotation
- grey boxes for images

**Safety.** Every attribute value is escaped, and colours must pass a whitelist (`#hex`, `rgb[a]()`, `transparent`, named colours). Text from the board can never become markup.

**Refresh.** `lib/server-thumbnail.ts` runs `refreshServerThumbnail(db, sceneId)` after MCP saves (`mutateBoard`, `writeElements`, `createBoard`) and after `restoreVersionOp`:

- It waits 1.5 s, so a burst of saves to one board renders once, and it never throws.
- It stores `scenes/<id>/thumbnail.svg` and points `thumbnailKey` at it.
- If the board is now empty, it clears `thumbnailKey` so deleted content is not shown.

**Precedence.** When the editor next uploads its PNG (ADR 0021), `thumbnailKey` points back at the PNG. That picture is sharper and has real fonts and images.

**Serving.** `GET /api/scenes/:id/thumbnail` sends the content type that matches the key. For SVG it adds `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, so the picture stays inert even when opened directly. Permanent delete removes both keys.

**MCP.** `get_board_image` returns the SVG as text when that is the current picture, cut at 60 kB. A PNG is still returned as an image.

### 6. Flaky "IdP groups" e2e test: repair through kcadm

The saved claim showed that, in CI, Keycloak (Postgres-backed, imported realm) sometimes issues carol's tokens with no `groups` claim at all. Signing in again does not help.

- `e2e/helpers.ts` now has `ensureKeycloakGroup(user, group)`. It runs `kcadm.sh` inside the Keycloak container: it prints carol's Keycloak groups and adds `eng` back if it is missing.
- The test then signs carol in again.
- The kcadm report goes to the CI log, so the next failure will show whether the membership itself was lost or only the claim.

## Consequences

- One migration-free PR. The new notification kind `comment_reply` is a TypeScript union value only, with no change to the database.
- Search results are now ordered by relevance. The keyset cursor exists only inside the server's paging loop, so the API and its clients do not change.
- A server SVG is a schematic. It shows no images, no real fonts and no hand-drawn look. It is replaced the next time a browser saves the board.
- The thumbnail refresh is in-process and best-effort. If a replica restarts inside the 1.5 s window, that refresh is lost; the next save or editor visit fixes it. A queue worker (P1.5) is still not needed.

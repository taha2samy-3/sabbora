# 0040: Hardening after the AI workspace release: token scope, safe uploads, saves that keep everything

- **Status:** Accepted
- **Date:** 2026-12-22
- **Phase:** P3.7 follow-up, fixes a review of PR #3 and PR #4

## Context
A review of the AI workspace, delta saves and CAD tools (PR #3) and the realtime catch-up fix (PR #4) found 17 problems:
- **Security:**
  - Token scopes were only checked when opening or creating a board.
  - The new upload route skipped the same-origin check.
  - Multipart bodies were buffered fully before their size was checked.
- **Lost data:**
  - Delta saves lost the z-order.
  - `restore_version` was undone by the next autosave.
  - A remote sync could drop an unsaved background change.
  - A stale Markdown render could overwrite a newer edit.
- **Infrastructure:**
  - The Drizzle snapshot for migration 0006 was missing.
  - The "Pause AI" state lived in one process's memory.
- **MCP tool bugs:** arrow routing, template arrows, code fences in `import_markdown`, folder paths, and the board graph.

## Decision
- **Token scope everywhere:**
  - Every workspace, search, graph and trash operation checks the token's allowed spaces, folders and boards.
  - Lists only show what is in scope, plus the parent folders needed to reach it. Writes outside the scope return 403.
  - `create_board` checks scope before it creates any folder.
- **Uploads:**
  - Browser-session uploads must pass `assertSameOrigin`.
  - Read-only tokens are refused before the body is read.
  - Bodies are read through a capped stream: 10 MB, plus 64 KB for the multipart envelope.
- **Saves keep the board intact:**
  - The server orders a partial save by Excalidraw's fractional `index`. The editor sends the full list when it sees a z-order change.
  - The editor counts persisted appState changes as unsaved when it decides whether a remote sync may reset its baseline.
  - A Markdown render is written only if the block's source and options are unchanged; otherwise it is queued again.
  - `restore_version` writes restored elements above the current versions, and deletes newer elements with tombstones. The database and the broadcast get the same data.
- **AI pause and rate limit are shared across replicas:**
  - The pause is stored in Valkey (`sab:ai-pause:<board>`, 7-day expiry), with an in-memory fallback.
  - `/api/mcp` limits each token to `MCP_RATE_LIMIT_PER_MIN` calls a minute (default 240; 0 turns it off) and answers 429 with `Retry-After`. Helm: `policy.mcpRateLimitPerMin`.
  - The editor reads the pause state when it opens, so the toggle survives a reload.
- **Rendering:** results that contain a transient failure (diagram or math error, or an image that failed to load) are not cached.
- **MCP tools:**
  - `linear()` keeps routed points, and makes elbow arrows only for orthogonal routes, with the fields Excalidraw 0.18 needs.
  - Template arrows are bound on both ends.
  - `import_markdown` ignores headings inside code fences.
  - `create_board` resolves `folder_path` under `folder_id`.
  - `list_boards({path})` without a space looks in the personal space.
  - `get_graph` pages only through boards the user can reach and reports `truncated`.
- **Migrations:** `0006_snapshot.json` was added, so `drizzle-kit generate` reports no changes.

## Alternatives
- **Sticky sessions for the AI pause:** they break on scale-down and with stateless MCP clients. Valkey is already deployed.
- **Always saving the full element list:** this would undo the delta-save gains on big boards. Sending the full list only on an order change keeps them.
- **Rejecting multipart bodies without Content-Length (411):** some clients stream. The capped reader covers both cases.

## Consequences
- **New unit tests:**
  - Merge ordering, save helpers, the restore plan and token scope.
  - The pause store, the rate limit, elbow arrows and template bindings.
  - Code fences.
- **Known limit:** `search_content` still checks access on one batch of up to 200 hits per query.

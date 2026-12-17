# 0021: Thumbnails generated in the editor (not a worker) in Phase 1

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
Spec 00 and PLAN specify a headless Chromium worker for thumbnails. That is a heavy container (~1GB) just for a small preview image.

## Decision
The editor generates a PNG via `exportToBlob` (max 480px) after saving, at most once every 15 seconds, as well as when closing the tab or leaving the board. It uploads it to `/api/scenes/:id/thumbnail` (must be PNG, max 1MB).

## Consequences
- No worker in Phase 1, so P1.5 is deferred.
- A board modified outside the editor (e.g., imported via API) will not get a thumbnail. The worker will be introduced when we need server-side rendering (Rich Blocks, exports, and API).

# 0031: Realtime: Socket.IO relays edits only, and saves perform a merge

- **Status:** Accepted
- **Date:** 2026-12-16
- **Spec:** [04-auth-idp-spaces](../specs/04-auth-idp-spaces.md) §6.4 & §7, and [05-docker-compose](../specs/05-docker-compose.md)

## Context
Two or more users edit the same board simultaneously. We need:
- Live visibility of each other's edits, cursors, and presence.
- Preventing anyone from overwriting a Markdown block another user is currently editing.
- Immediate enforcement if permissions change while a board is open.

Previously, saving used optimistic concurrency: if someone else saved first, the server returned 409 and the page had to reload.

## Decision
- **`apps/realtime`:** Socket.IO on `/socket.io` (Caddy proxies to `realtime:3002`), backed by the Valkey adapter so multiple instances can run horizontally.
  - **Stateless relay (no persistence):** relays `sync` (changed elements), `pointer`, `peer`, and `lock` events between users viewing the same board.
- **Ticket-based authentication:**
  - The web app issues an HMAC-signed ticket (using `APP_SECRET`) valid for 60 seconds, containing the session, user, and board.
  - The realtime server verifies the signature, then checks the DB directly to confirm the session is still active and computes the role using the same `sceneAccess` as the web app ([ADR 0030](0030-sharing-and-groups.md)).
  - The `Origin` must match `APP_URL`.
- **Edits restricted to editors:** if a viewer or commenter sends `sync`, it is rejected even if sent outside the UI.
- **Live permission enforcement:**
  - The web app publishes to `sab:permissions` on any share or group change, and to `session:revoked` when a session is revoked.
  - The realtime server recomputes roles for all connected clients:
    - If a user's role changes, it emits `role`, transitioning an editor to view-only without reloading.
    - If access is removed, it emits `access-removed` and disconnects the socket.
  - It also recomputes every minute to catch expired share links.
- **Saves now merge:**
  - `PUT` accepts all elements, including deleted ones, and merges them element-by-element with stored state: higher `version` wins, and on a tie, lower `versionNonce` wins (the same rule Excalidraw uses).
  - Deletions leave a small tombstone in `data.tombstones` for 7 days so a late save cannot resurrect a deleted element. `data.elements` continues to hold only live elements as before.
  - No more 409 conflicts.
  - The merge function is pure in `@sabbora/shared` (`mergeElements`) and covered by unit tests, including commutativity (save order does not matter).
- **In the browser:**
  - Incoming edits from peers are applied via Excalidraw's `reconcileElements`.
  - Cursors render via Excalidraw's `collaborators`, with avatar badges in the top bar for active peers.
  - Newly joined clients receive elements modified in the last 10 minutes from existing peers, while the rest came from the initial page load.
  - Images added by another user load as soon as their autosave uploads them.
- **Soft lock:** opening a Markdown block editor emits `lock`. Anyone else attempting to open the same block sees "X is editing this block". The lock releases when the editor closes or the connection drops.

## Alternatives
- **Server-side persistence (snapshots from realtime):** a single writer, but it would have broken the existing autosave flow and all its tests and integrations (image uploads, thumbnails). Merging on `PUT` achieves the same result without making the realtime service a single point of failure for saving.
- **Yjs/CRDT:** heavy for Excalidraw, whose elements already carry per-element versions.

## Consequences
- If the realtime service goes down, boards remain editable and savable, just without live collaboration.
- Every editor persists everyone's changes (the merge is idempotent), resulting in slightly more `PUT` requests.
- `mise run dev` runs both `web` and `realtime` together. Compose includes a `realtime` service (profile `app`).

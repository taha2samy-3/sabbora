# 0051: Fixes from the PR #8–#23 review

- **Status:** Accepted
- **Date:** 2026-12-30
- **Plan:** [plan 0004](../plans/0004-review-pr8-23-defects.md)

## Context

A review of PRs #8–#23 found defects in security, drawing quality, folder delete and data integrity. Two of them were reported by users:

- **Blurry drawings.** Markdown blocks are stored as low-resolution PNGs, so they look blurry.
- **Folder delete refuses.** A folder with anything in it cannot be deleted.

## Decisions

### 1. Public embeds are opt-in and follow the share-link policy (C1)

`/embed/<token>` can be read without signing in.

**Rules:**
- It is off unless the instance sets `PUBLIC_EMBEDS_ENABLED=true`.
- Only the board **owner** can create an embed.
- Every embed expires within `SHARE_LINK_MAX_DAYS` (default 30 days). Embeds created before this change never expire, so they are treated as expired.
- An embed works only while its creator is active and still owns the board. A move, an unshare or the creator leaving ends it.

**Framing:**
- Framing is allowed only from `EMBED_FRAME_ANCESTORS`, plus the app itself. The value is an allow-list of origins; `*` and other tricks are dropped.
- Embed pages send `Referrer-Policy: no-referrer`.

**Audit:** revoking an embed is audited.

### 2. Token scope applies everywhere a token can reach (C2, C3)

These MCP tools and routes now call the same `assertInScope` / `scenesInTokenScope` as the workspace operations:
- `create_doc`
- the book tools
- `find_related`
- the Web Clipper

`assertInScope` is exported from `workspace-ops.ts` for this.

### 3. Back-channel logout checks the token is ours (C4)

A logout token is accepted only when all of these hold:
- `aud` contains our `OIDC_CLIENT_ID`.
- `iat` is within 5 minutes.
- `exp` has not passed.
- `jti` is used only once (stored in Valkey with `SET NX`, or in memory when Valkey is not configured).

JWKS is cached for 10 minutes.

### 4. A board always stores the vector SVG of a Markdown block (A1)

**What was wrong:**
- PR #8 rasterised every block over 1.5 MP or 2048 px into a PNG of at most 2048 px / 4 MP.
- It uploaded that PNG under the SVG's content-hash file id.
- The files route keeps the first upload (`onConflictDoNothing`) and caches it as `immutable` for a year.
- So long blocks became blurry for everyone, permanently.

**What we do now:**
- **Upload:** the editor uploads `persistableFile()`, which is always the SVG behind any on-screen proxy.
- **When a proxy is used:** only for SVGs of 1 MB or more. Size alone is no longer a reason, because smooth-zoom already scales the cached drawing while zooming.
- **Proxy resolution:** at least 2×, up to 4× (2× the device pixel ratio), within 8192 px / 16 MP.
- **New file ids:**
  - Block SVGs carry a mark (`<!-- sab-block v2 -->`), so a sharp re-render gets a new content-hash id.
  - Without it, the new SVG would get the same id as the old PNG and be dropped by `onConflictDoNothing`.
- **Repair:** when an editor opens a board, every block whose stored file is a PNG is re-rendered once from its Markdown source.
- **Thumbnails:** now 960 px, with an upload limit of 2 MB.

### 5. Deleting a folder moves its whole tree to Trash as one batch (B1, B2)

**Delete:**
- Deleting a folder soft-deletes the folder, every folder below it and their boards, all at **one instant**.
- That shared instant identifies the batch.

**Trash:** lists only the top of each batch.

**Restore:**
- Restoring the folder brings back the whole batch.
- Restoring any item also restores its deleted ancestor folders (only those folders, not their other contents).
- If an ancestor was purged, the item moves to the space root.

**Purge:**
- Purge removes the whole batch, including its stored files.
- Folders that had been deleted on their own under it move to the root.

### 6. Integrity

**draw.io import (D1):**
- Fresh element ids and random nonces.
- Compressed diagrams are supported.
- The append happens in a transaction with `FOR UPDATE`, capped at `MAX_ELEMENTS`.

**Doc checkpoints (D2):** they keep `docMd` and properties, and restore brings both back.

**Templates (D3):** they copy their images and Markdown pictures into their own storage, and new boards get their own copies.

**Locks (D4, D5, E4):**
- Workshop votes and Daily notes are serialised with advisory locks.
- Tag rename re-reads rows under `FOR UPDATE` and renames inline `#tags`, but not inside code fences or headings.

**Review deck (C5, D6):** it finds cards in the user's own accessible docs, using `listAccessibleScenes`. It shows only cards whose doc is still accessible.

**Extract (C6):** extracting a heading needs edit rights on the folder.

**Git webhook (C7):**
- It writes only while the binding's creator can still edit the doc.
- It writes under a row lock.
- It never writes to deleted docs.

**Mention email (D7):**
- It is a real SMTP dialogue: replies are checked, including multi-line ones.
- It supports `SMTP_URL`, optional implicit TLS, and AUTH PLAIN over TLS only.
- Subjects are RFC 2047 encoded, and a display-name From is accepted.

**Bad JSON (E2):** a bad JSON body gets a 400 instead of a 500. This is fixed once, in `handle()`.

## Not done here

**E1, search indexes:** adding a trigram/GIN index needs a migration, so it gets its own PR. Comment search now gets the same Arabic normalisation as content search.

**C8, PDF sandbox:** we keep PDFs without a CSP `sandbox`. The in-app viewer frames the browser's own PDF viewer, which refuses to run under `sandbox`. Audio uploads are now checked by their magic bytes.

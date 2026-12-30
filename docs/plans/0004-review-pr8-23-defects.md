# Plan 0004: Defects found in the PR #8–#23 review

- **Date:** 2026-12-30
- **Scope:** PRs #8–#23. All are merged into `main` at `f708a87`.
- **Method:** The code was read on current `main`. Every item below was checked against today's code, so it is not just a reading of an old diff.
- **Status:** Fixed in PR `fix/review-pr8-23` ([ADR 0051](../decisions/0051-review-fixes-pr8-23.md)), except the items marked ⬜ below.

| Item | Status |
|---|---|
| A1 sharp Markdown blocks + repair, A2 960 px thumbnails | ✅ |
| B1 folder tree delete, B2 restore ancestors / purge batches, B3 clear 403 message | ✅ |
| C1 embeds, C2 MCP token scope, C3 clipper scope, C4 back-channel logout, C5 review access, C6 extract folder rights, C7 git webhook | ✅ |
| C8 audio magic bytes | ✅ (PDF `sandbox` CSP not applied: it breaks the browser's PDF viewer in our iframe) |
| D1 draw.io import, D2 doc checkpoint restore, D3 template files, D4 vote lock, D5 tag rename, D6 review discovery, D7 SMTP | ✅ |
| E1 Arabic comment search + search indexes | ✅ (`0014`: `pg_trgm` + `sab_search_norm` GIN indexes, [ADR 0052](../decisions/0052-graph-forces-search-trigram.md); `ts_rank` ordering deferred) |
| E2 bad JSON → 400, E3 viewport throttle, E4 Daily note lock | ✅ |
| A3 blur on plain shapes / pen | ⬜ waiting for a screenshot |

Severity:
- **Critical**: data leak or permission bypass.
- **High**: data loss or a broken core feature.
- **Medium**: wrong behaviour that has a workaround.
- **Low**: polish or performance.

---

## Track A: Drawing quality (user report: "دقة الرسم سيئة")

### A1. Big Markdown blocks are stored as a low-resolution PNG, permanently (High)

**Where**
- `apps/web/src/app/s/[sceneId]/markdown/render-proxy.ts:12-13` (PR #8)
- `markdown/markdown-blocks.tsx:193`
- `board-editor.tsx:298`
- `api/scenes/[sceneId]/files/[fileId]/route.ts:62,85`

**What happens**
1. A Markdown block gets the "bitmap proxy" when either:
   - its area is at least 1.5 MP (for example 800×1900 px), or
   - one side is longer than 2048 px.
2. The block is then rasterised to a PNG.
   - The scale is capped at `min(DPR, 2)`.
   - It is also capped by `2048 / longest edge` and `sqrt(4 MP / area)`.
   - Example: a long 760×3000 block gets scale 0.68. It is blurry even at 100% zoom on a normal screen, and worse on Retina or when zoomed in.
3. The PNG is added under the **SVG's content-hash fileId**. The save loop then uploads every image file, so the PNG goes to SeaweedFS in place of the SVG.
4. The files route then makes this permanent:
   - It uses `onConflictDoNothing`, so the first upload wins forever.
   - It serves files with `Cache-Control: immutable, max-age=1y`, so browsers keep the blurry PNG for a year.
5. Result: every collaborator, every later load, and every PNG/SVG export gets the blurry bitmap. Re-rendering the same Markdown does not fix it, because it produces the same fileId.

**Fix direction**
- Never persist the proxy. Always store and upload the SVG.
- Use any bitmap only for on-screen display, and give it a separate in-memory id.
- Render big blocks in tiles or pages, not as one capped bitmap.
- Write a repair script for existing boards: find rich-block image elements whose stored file is `image/png`, re-render them from `customData` source, and give them a new fileId.

### A2. Board thumbnails are 480 px (Low)

**Where:** `board-editor.tsx:251`

**What happens:** dashboard cards and the hover preview (`page-preview.tsx`) show the thumbnail at about 330–400 CSS px. On a DPR-2 screen that needs about 800 px, so thumbnails look soft.

**Fix direction:** use `maxWidthOrHeight` of about 960, encoded as WebP.

### A3. Needs confirmation from the user (screenshot)

The code shows no other change to canvas resolution:
- `devicePixelRatio` handling is unchanged.
- `smooth-zoom.ts` restores `shouldCacheIgnoreZoom` after 350 ms.
- There is no CSS scaling on the canvas.

So we need to know where the blur shows up:
- If it is on **Markdown blocks**, A1 is the cause.
- If it is on **plain shapes or pen strokes**, it needs a separate investigation: browser zoom, Excalidraw's canvas size limit at high zoom, or a stuck `shouldCacheIgnoreZoom`.

### A4. Improvements to plan (not bugs)

- Render Markdown blocks at the real DPR × zoom when zoom settles, not at a fixed 2×.
- Show a "sharpening…" state while big blocks re-render.
- Add a quality setting: "Performance" (proxy allowed) or "Quality" (always vector).

---

## Track B: Folder delete (user report: "مش بيرضى يمسح الفولدر")

### B1. Only empty folders can be deleted, and the error is easy to miss (High, UX)

**Where:** `apps/web/src/app/spaces/actions.ts:177-206`, alert in `spaces/[spaceId]/page.tsx:447`

**What happens**
1. `deleteFolder` refuses to delete when the folder has any active board, doc or subfolder.
2. It then redirects the user **into** that folder with `?error=folder_not_empty`.
3. The user sees the folder's own contents with a small alert at the top. It looks as if "delete did nothing".
4. Nested folders must be emptied one level at a time.
5. There is no recursive delete and no "move contents to trash", even though Trash exists since PR #8.

**Fix direction:** soft-delete recursively.
- The folder, its subfolders and their boards all go to Trash with a shared `deletedAt` / batch id.
- Show a confirm dialog with counts ("3 boards, 1 folder will move to Trash").
- Stay on the parent page.
- Restoring the folder restores the whole batch.

### B2. Restore can bring back items that nobody can see (Medium)

**Where:** `lib/workspace-ops.ts:890` (board) and `:914` (folder)

**What happens**
- Restoring a board whose folder is still deleted, or a folder whose parent is still deleted, clears `deletedAt` only on that one item.
- The item hangs under a deleted parent. It is invisible in the dashboard and also gone from Trash, so it looks like data loss.
- Purge has a related problem. Purging a folder hard-deletes it, but trashed subfolders keep a dangling `parent_id`, because `collections.parent_id` has no foreign key.

**Fix direction**
- On restore, also restore the deleted ancestors, or move the item to the space root.
- Give `parent_id` a foreign key, or cascade purges to trashed children.

### B3. Errors from server actions are a bare 404 (Low)

**What happens:** when the role check fails, `editorOf` → `notFound()` shows a full 404 page, not a message.

---

## Track C: Security and permissions

### C1. Embed links publish boards and docs to the whole internet, bypassing the share policy (Critical)

**Where:** `apps/web/src/app/api/embeds/route.ts:62`, `app/embed/[token]/page.tsx`, `proxy.ts:13` (PR #12)

**What happens**
- Any **editor**, not only an owner, can create an `/embed/sbe_…` link.
- The link works **with no sign-in**.
- `expiresInDays` may be `null`, which means the link never expires.
- This skips all the controls on normal share links:
  - `MAX_LINK_ROLE`
  - `SHARE_LINK_MAX_DAYS`
  - redeeming a share link needs a signed-in user (`redeemShareLink(person)`)
- The page renders full doc Markdown, or the text of up to 20 board text elements.
- On top of that, `/embed/*` drops all our security headers (CSP, nosniff, Referrer-Policy and the rest) and sets only `frame-ancestors *`.
- There is no audit entry when an embed is revoked.

**Fix direction**
- Put embeds behind an admin setting that is off by default.
- Allow owners only.
- Require an expiry capped by `SHARE_LINK_MAX_DAYS`.
- Keep the normal headers and change only `frame-ancestors`, using an allow-list env.
- Audit revokes.
- Revoke embeds when the board moves or its access becomes stricter.

### C2. MCP doc tools ignore token scope (folder- or space-limited PATs) (High)

**Where:** `lib/mcp/doc-tools.ts` (PR #10 and #13):
- `create_doc` (line 46)
- `list_book_chapters` (242)
- `reorder_book_chapters` (288)
- `export_book_markdown` (331)
- `find_related` (373)

**What happens**
- These tools check only `folderRoleFor` / `batchScenesForUser`.
- They never call `assertInScope` / `isWithinTokenScope`, which the PR #5 token scopes need.
- Result: a token limited to folder A can create docs, reorder or export books, and read related-doc excerpts anywhere the user has access.

**Fix direction:** use the same `assertInScope` pattern that `workspace-ops.ts` uses, and add one unit test per tool with a scoped actor.

### C3. Web Clipper token-scope check is incomplete (Medium)

**Where:** `app/api/clip/route.ts:45-52`

**What happens**
- A folder-scoped token that sends no `collectionId` can write to the **space root**.
- Subfolders of an allowed folder are refused, because the check compares exact ids, not the folder chain.

**Fix direction:** use `isWithinTokenScope` with `folderChainIds`.

### C4. Back-channel logout does not check `aud`, `iat` or `jti` (Medium)

**Where:** `app/api/auth/backchannel-logout/route.ts:49`

**What happens**
- A logout token that Keycloak issued for **another client** in the realm is accepted, and it logs our users out.
- There is no replay protection and no expiry check.
- JWKS is fetched again on every request.

**Fix direction**
- Require `aud` to contain our `client_id`.
- Check `iat` within a small window.
- Keep `jti` in a short Valkey set.
- Cache JWKS.

### C5. Review cards keep showing content after access is revoked (Medium)

**Where:** `app/api/review/route.ts:68`

**What happens:** due cards are returned without checking access again, and without checking that the doc is not deleted. A user who lost access to a doc still sees its flashcard text.

### C6. "Extract heading to new doc" can create a doc in a folder the user cannot edit (Medium)

**Where:** `app/api/docs/[sceneId]/extract/route.ts:55`

**What happens:** it checks edit rights only on the **source doc**. That right may come from a share on that one doc. The new doc is then created in the doc's folder without `folderRoleFor` + `canEdit`.

### C7. The git webhook keeps writing after the creator loses access (Low)

**Where:** `app/api/webhooks/git/[bindingId]/route.ts:59`

**What happens**
- It never checks that the binding's creator can still edit.
- It writes to soft-deleted docs.
- It does not lock or bump against live editors (no `FOR UPDATE`, no live event).
- It expects a custom `payload.markdown` field that real GitHub/GitLab push events never send. The feature does not work with real providers.

### C8. Audio and PDF serving (Low)

**What happens**
- Uploaded audio is checked only by its `content-type` header, not by magic bytes.
- PDFs are served without `Content-Security-Policy: sandbox`.

Low risk, because `nosniff` is set.

---

## Track D: Data integrity and correctness

### D1. draw.io import can collide element ids and lose concurrent edits (High)

**Where:** `apps/web/src/app/api/scenes/[sceneId]/import/drawio/route.ts:40`, `lib/drawio.ts:80,156`

**What happens**
- Element ids come straight from draw.io cell ids ("2", "3", …).
- Importing the same file twice, or two files, creates **duplicate ids**, and Excalidraw reconcile then drops elements.
- All elements get `version: 1, versionNonce: 1`, so clients that already hold the same id ignore them.
- The route reads `scene.data`, appends, and writes it back with no version guard or lock. Edits saved in between are lost.
- The import skips the normal save pipeline: element limits, validation and tombstones.
- Compressed `.drawio` files, which draw.io saves by default, are rejected.

**Fix direction**
- Generate fresh ids and map draw.io ids to them.
- Use random `versionNonce` values.
- Apply the import through the same save/merge path as `board-ops` (transaction with `FOR UPDATE`).
- Support deflate+base64 diagrams.

### D2. Restoring a doc version does not restore its text (Medium, needs confirmation)

**Where:** `lib/mcp/board-ops.ts:540`

**What happens:** doc checkpoints store `docMd` in `data.appState.docMd`, but `restoreVersionOp` writes only `data`. After a "restore", `scenes.doc_md` is unchanged.

### D3. Templates lose images and Markdown files (Medium)

**Where:** `app/api/templates/route.ts:106`, `app/api/scenes/route.ts:78`

**What happens**
- A template copies only the elements.
- Image and rich-block files belong to the source board (`keys.sceneFile(sceneId, …)`), so boards made from the template show broken images.
- New boards are also not search-indexed.

### D4. Workshop vote limit can be exceeded (Low)

**Where:** `app/api/scenes/[sceneId]/workshop/route.ts:108`

**What happens:** it reads the count and then writes, without a transaction. Fast double-clicks go past `votesPerUser`. The `elementId` is also not checked.

### D5. Tag rename can lose edits (Low)

**Where:** `app/api/properties/rename-tag/route.ts:38`

**What happens**
- `properties` is read outside the transaction and written back whole, with no lock. A doc saved in between loses its property change.
- Inline `#tags` in the body are not renamed.
- It is capped at 1000 accessible scenes.

### D6. Review deck finds cards in only 200 arbitrary docs (Medium)

**Where:** `app/api/review/route.ts:37`

**What happens**
- It selects **all docs in the instance** with `LIMIT 200` and no order, and only then filters access.
- Most users get no cards once the instance has more than 200 docs.
- It also inserts on every GET.

**Fix direction:** use `listAccessibleScenes`, and create cards when the doc is saved.

### D7. The mention email sender reports success even when it fails (Medium)

**Where:** `lib/smtp-notify.ts:54`

**What happens**
- It writes one command per received data chunk and ignores reply codes, so a `550` still counts as "ok".
- It has no TLS or AUTH, so it works only with Mailpit, not a corporate relay.
- The Subject is not RFC 2047 encoded, so Arabic names are garbled.

**Fix direction:** use nodemailer, or a small reply-code state machine.

---

## Track E: Performance and polish

- **E1. Search does full table scans.** `lib/search-index.ts` uses `to_tsvector(...) @@` plus `ILIKE` on unindexed expressions, and orders by id, not by relevance. Comment search has no Arabic normalisation.
  - Fix: a GIN/trigram index on a stored normalised column, and `ts_rank`.
- **E2. Bad JSON gives a 500.** Many new routes call `JSON.parse(...)` before `safeParse`. Bad JSON returns `500 internal error` and logs a stack trace, where it should return 400.
  - Fix: a shared `readJson(req, max)` helper.
- **E3. Follow-me viewport events have no rate limit.** The realtime server has no throttle on `viewport` events. It relies only on `volatile`.
- **E4. Daily note can create two "Daily" folders** if two requests run at the same time. There is no unique constraint.

---

## Suggested fix order

1. **C1** (embeds) and **C2** (token scope). These are security issues and should be fixed first.
2. **A1** (Markdown proxy, plus the repair script) and **B1** (recursive delete). These are the two problems users reported.
3. **D1, B2, D2, D3, D6, D7.**
4. Everything else (C3–C8, D4–D5, E*).

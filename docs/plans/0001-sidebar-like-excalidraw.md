# Plan 0001: One sidebar like the original Excalidraw (Search · Library · Notes · Presentation)

- **Status:** Steps 1–3 done: one sidebar, library search, Notes, **Comments**, **Presentation**, sticky notes ([ADR 0043](../decisions/0043-comments-and-presentation.md)). Left: mention notifications, "Follow me", step 4.
- **Date:** 2026-12-22
- **Related:**
  - [ADR 0041](../decisions/0041-excalidraw-libraries.md) (libraries on the server)
  - P3.4 (comments and notes)
  - P3.5 (libraries, templates, presentation)

## 1. Goal
The board should feel like the original Excalidraw:
- **One toggle button.** A single sidebar button at the top right, next to Share, opens one sidebar.
- **Tabs** in that sidebar (it doesn't have to look exactly like the original; we take what works best):

  | Tab | Icon | What it is |
  |---|---|---|
  | Search | 🔍 | Excalidraw's own search of the text on the board (exists today) |
  | Library | 📖 | The library **with its own search box** ("Search library", "Library matches", Esc to clear) |
  | Notes | 📝 | Our notes panel (ADR 0034 notes), moved into the sidebar |
| Comments | 💬 | Threads pinned to a spot or an element, with replies, mentions and resolve, like the original |
  | Presentation | 🖥 | Frames as slides: list, reorder, present |

- **Pin and close.** The sidebar can be pinned (docked) or closed, like the original. It follows dark mode.

## 2. Decisions taken
1. **Stay on Excalidraw 0.18.1 (stable)** and build the library search ourselves.
   - The library search in Excalidraw's `next` build is a pre-release, and an upgrade would touch the Markdown blocks, the minimap and the font assets.
   - Ours does the same job and searches more: item names, the text inside items and the name of the library the item came from.
   - We revisit this when Excalidraw ships a stable release with search.
2. **Notes and Comments are two tabs.**
   - Notes are documents: Markdown, levels, several linked elements.
   - Comments are conversations: short messages, replies, resolve.
   - Merging them would make both worse.
3. **The sidebar opens docked.**
   - An undocked Excalidraw sidebar closes on any click on the board, which breaks "link to object" in notes.
   - The pin button undocks it, and the choice is remembered per browser.

## 3. Step 1: one sidebar ✅ (done)
- **The toggle:**
  - One toggle button in the header, next to Share (`sidebar-toggle`), with a badge showing the notes count.
  - It replaces our "Notes" button and Excalidraw's own "Library" button, which is hidden.
- **The tabs:**
  - Search, the board text search (Excalidraw's, Ctrl+F).
  - Library, with our **search box** (`library-search.tsx`):
    - Typing hides the normal list and shows "Library matches".
    - Click a match to add it in the middle of the view, or drag it onto the board.
    - Esc clears the box. Previews are drawn locally with `exportToSvg`.
  - Notes: `NotesPanel` rendered into the tab through a portal. Its markers on the board stay where they are.
- **Shortcuts:** Alt+L opens Library and Alt+N opens Notes. Pressing the same shortcut again closes the sidebar.
- **Server:** `GET /api/library` now also returns `sources` (item id → library name), so searching "IT Logos" finds that library's items.
- **e2e:** tests open notes through `openNotes()` (toggle, then the Notes tab).

## 4. Step 2: Comments (threads) — **high value** ✅ done (notifications for mentions left)
**Why it matters:** this is the main thing people use in a shared board for review ("is this the right size?", "approved ✅").
- **What notes don't cover:** they're good for documents, but missing:
  - replies;
  - who wrote what, and when;
  - @mentions that notify someone;
  - resolve/reopen;
  - a pin at an exact spot.
- **Who gets it:** viewers with the comment right (ADR 0010) can comment without edit rights, so it opens review to more people.

**Plan:**
1. **Data:**
   - `comment_threads`: id, scene_id, anchor `{x, y}` or `elementId`, resolved_at/by, created_by.
   - `comments`: id, thread_id, author, body (short Markdown), mentions[], edited_at, deleted_at.
   - Permissions from the board role: comment rights = create and reply; your own = edit and delete; editor = resolve anyone's.
2. **API:**
   - `GET/POST /api/scenes/<id>/comments`, plus `PATCH/DELETE` for one comment and for resolve.
   - Changes are pushed over the realtime socket (`comment:changed`), so others see them right away.
3. **Board:**
   - A "Comment" tool (C): a click on the board or on an element drops a pin and opens the box.
   - Round avatar pins sit on the board and move with their element, like the note markers.
   - Pins can be hidden with one button.
4. **Comments tab:**
   - Threads, newest first: avatars, name, "an hour ago", the first message, and "3 replies".
   - Filters: open / resolved / mine.
   - Clicking a thread scrolls to its pin and opens it.
5. **Mentions:**
   - `@` lists the people who can see the board.
   - A mention sends an in-app notification, and Teams too when it's connected (ADR 0035).
6. **MCP:**
   - `list_comments`, `reply_comment` and `resolve_comment`, so the AI can answer review questions.
   - Its replies are marked "AI".
7. **e2e:** a pin on an element, a reply from a second user over realtime, resolve, and viewer rights.

**Size:** medium–large (a table, an API, realtime, UI). **Risk:** low; it builds on notes and realtime, which exist.

## 5. Step 3: Presentation — **medium value** ✅ done ("Follow me" left)
**Why it matters:** "present the board in a meeting" is common for architecture reviews and demos.
- Frames already exist, and `create_frame` already calls them slides, so most of the work is UI.
- It matters less than comments: people can already zoom to a frame by hand.

**Plan:**
1. **Presentation tab:**
   - The board's frames in order, with thumbnails (`exportToSvg` of the frame).
   - Drag to reorder (stored in `customData.sabbora.slide`), and double-click to rename.
   - Buttons: "Present" and "Frame from selection".
2. **Present mode:**
   - Full screen, view and zen mode, and `scrollToContent(frame, { fitToViewport: true, animate: true })`.
   - Keys: ← → Space PageUp/PageDown, and Esc to exit.
   - A small bar with the slide number, the laser pointer and exit.
3. **Follow me (realtime):** everyone watching follows the presenter's slide.
4. **MCP:** `list_slides`, `reorder_slides` and a `make_presentation` prompt (the AI builds slides from a board).
5. **e2e:** 3 frames presented with the keyboard, and the order survives a reload.

**Size:** medium. **Risk:** medium (view and zen mode with our overlays: Markdown blocks, minimap, markers).

## 5b. Sticky notes ✅ (done)
- A toolbar tool (N, after Markdown) like the original's: a click drops a 200×200 yellow note with the date in its corner and starts typing.
- It's plain Excalidraw underneath: a filled rectangle with bound text, grouped with the date text (`customData.sabbora.kind = "sticky"`).
- Double-click types in it straight away, where Excalidraw would first enter the group.
- **Linked to notes** ([ADR 0043](../decisions/0043-comments-and-presentation.md)):
  - Colors are levels.
  - The Notes tab lists stickies.
  - "Make it a note" and "Pin on board" link a sticky and a note, and the note's text is shown on the sticky.

## 6. Step 4 (optional): library extras
- "Get libraries" inside the Library tab: the public catalog through our server (`/api/library/catalog`), with an "Add" button.
- "Logos" in the search results: the Iconify search the MCP uses (`search_icons`), placed as an image.

## 7. Order
| Step | Value | Size | Status |
|---|---|---|---|
| 1. One sidebar + library search + Notes tab | High | Medium | ✅ done |
| 2. Comments (threads) | **High** | Medium–large | ✅ done (mention notifications next) |
| 3. Presentation | Medium | Medium | ✅ done ("Follow me" next) |
| Sticky notes (N) | Medium | Small | ✅ done |
| 4. Library extras | Low–medium | Small | Optional |

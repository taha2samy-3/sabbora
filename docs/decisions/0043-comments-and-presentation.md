# 0043: Board comments (threads) and presentation from frames

- **Status:** Accepted
- **Date:** 2026-12-22
- **Phase:** P3.4 (comments), P3.5 (presentation)
- **Plan:** [plan 0001](../plans/0001-sidebar-like-excalidraw.md), steps 2 and 3

## Context
- Notes ([ADR 0027](0027-board-notes.md)) are documents: Markdown, levels, several linked elements.
- Review needs conversations instead: short messages, replies, who said what and when, @mentions, and resolve.
- Presentations: frames already exist and the AI already makes them (`create_frame`), but there was no way to show them as slides.

## Decision
### Comments
- **Storage.** Two tables:
  - `comment_threads`: board, pin, resolved by/at.
  - `comments`: body, mentions, `via_ai`, author.
  - Migration `0008_comments`.
- **Pins.** A pin is either:
  - an element plus an offset, so it follows the element; or
  - a spot on the board.

  If the element is deleted, the pin stays where it was.
- **Messages are plain text.**
  - No Markdown, so nothing in a comment is ever HTML.
  - @mentions are user ids chosen from the people search, and are highlighted in the text.
  - Unknown ids are dropped.
- **Rules.** These live in `lib/comments.ts`, used by both the API and MCP:
  - Anyone with comment rights can start a thread and reply. A reply reopens a resolved thread.
  - People edit and delete their own messages. Editors can delete anyone's.
  - Commenters resolve the threads they started; editors resolve any thread.
  - Deleting the last message deletes the thread.
- **Limits:**
  - 4000 characters per message.
  - 2000 threads per board.
  - 500 messages per thread.
- **Live updates.** A new `sab:board-event` Valkey channel goes through the realtime server as `board-event`. Open editors fetch the comments again. Notes use the same event, so notes are live now too.
- **UI:**
  - Pins on the board show the author's avatar and the message count, and can be hidden.
  - The Comments tab has filters: open, resolved, mine.
  - With a selection, "Comment" pins on the selected element; otherwise you click the board.
  - Alt+C opens the tab.
- **MCP:**
  - `list_comments`, `add_comment`, `reply_comment` and `resolve_comment`. AI messages are marked `via_ai` and show a ✨.
  - A new prompt, `answer_comments`.
- **Not yet:** notifications for mentions (in-app, email, Teams). The mentions are stored, so this can be added without changing data.

### Presentation
- **Slides are frames.**
  - The order is stored on each frame as `customData.sabbora.slide`.
  - Frames without a number follow in reading order (`lib/slides.ts`, shared by the editor and MCP).
- **Presentation tab:**
  - Thumbnails drawn with `exportToSvg(exportingFrame)`.
  - Move up and down, double-click to rename, and "Frame from selection" (a 16:9 frame around the selection, containing it).
- **Present mode:**
  - The board area goes full screen in view and zen mode, without frame borders or names.
  - Each slide is fitted with `scrollToContent(frame, { fitToViewport })`.
  - Keys: ← → Space PageUp PageDown Home End. Esc (or leaving full screen) ends it and restores the view.
  - A bottom bar has a counter, the laser pointer and exit.
- **MCP:** `list_slides` and `reorder_slides`, plus a new prompt, `make_presentation`.
- **Not yet:** "Follow me", where viewers follow the presenter's slide over realtime.

### Notes and sticky notes: one kind of note, two views
- **Colors are levels.**
  - A sticky's background is its note level, using Excalidraw's own light swatches (`lib/sticky-core.ts`).
  - Changing the background in Excalidraw's palette changes the level.
  - The default light yellow means "no level"; Warning is a darker yellow.
- **On the board.** The Notes tab lists the stickies in an "On the board" section that follows the same color filter.
- **"Make it a note"** turns a sticky into a full note (Markdown, levels, links). The sticky is linked to the note (`customData.sabbora.noteId`, and the note links the sticky), so the note's marker sits on it.
- **"Pin on board"** turns a note into a sticky in a free spot near the middle of the view.
- **The note is what you edit.**
  - Saving the note rewrites the linked sticky: plain text and its level color.
  - We wrap the text and shrink the font to fit, because Excalidraw only wraps text a person types.
  - Double-clicking a linked sticky opens its note.
- **Deleting the note** keeps its sticky as a plain one.
- **Why not one storage:**
  - Notes need only comment rights and stay out of the drawing.
  - Stickies are part of the drawing (export, undo) and need edit rights.
  - The link gives each the other's strengths without losing either.

## Consequences
- Review can happen on the board itself, and the AI can take part.
- Comments live outside the scene JSON, like notes: they don't slow saves and they survive a restore of an older version.
- A presentation is just frames on the board: export, MCP and realtime need nothing new.

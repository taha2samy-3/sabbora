# 0027: Board notes: dedicated table and links to board elements

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
The user requested a separate button that opens Markdown notes, with the ability to link any note to one or more elements on the board for recording, reviewing, and organizing context.

## Decision
- **Storage:** a `scene_notes` table with `id`, `scene_id`, `body` (Markdown, up to 100KB), `element_ids` (jsonb), author, and timestamps. **Not inside the scene JSON**, for these reasons:
  - Notes can be edited independently without colliding with the board's optimistic concurrency.
  - Later they will support comments, mentions, and search.
  - They do not bloat the board payload.
- **Permissions:** same permissions as the board ([ADR 0006](0006-additive-permissions.md)). Viewers can read, editors can create/edit/delete, and unauthorized users receive 404. Limits: 500 notes per board and 200 element links per note.
- **Links:** stored as Excalidraw element IDs. If an element is deleted, the link remains and appears struck through.
- **UI:**
  - A Notes button next to Library showing the note count.
  - A right-hand panel displaying notes rendered as sanitized Markdown, with notes linked to currently selected elements listed first and highlighted.
  - Below each note, chips for linked elements; clicking a chip selects and navigates to the element.
  - Each linked element displays a small badge with its note count; clicking it opens the note.

## Addendum: Notes v2 (P1.16)
- Each note now has `dir` (Auto/RTL/LTR), `color`, and `labels`:
  - `color` is a key from a fixed 8-color palette (red, orange, yellow, green, teal, blue, violet, gray), or `null` for the default color. We store the key rather than hex so themes can adapt its appearance.
  - `labels` are free-form text, up to 10 per note and 32 characters per label, deduplicated case-insensitively.
- **Legend:** the meaning of each color is stored per board in `scenes.note_legend`, editable only by editors (`PUT …/notes/legend`). Every board starts with default levels modeled after GitHub alerts: red = Critical, orange = High, yellow = Warning, violet = Important, blue = Info, teal = Tip, green = Done, gray = Low. Any board-customized name overrides the default, and clearing it restores the default.
- **Filtering** in the panel: matches any selected color **and** any selected label. The badge on an element takes the color of the first note linked to it.
- **GitHub alerts:** notes are categorized by level (color) only. Therefore the note editor does not include alert toolbar buttons, since they duplicated the same concept (Note, Tip, Important, Warning alongside Info, Tip, Important, Warning). Manually typed alerts still render as colored callout boxes. Alert buttons exist only in the Markdown block editor, where there is no level selector. If text is selected, it is wrapped in the alert; otherwise an empty alert is inserted.
- **Element badges** have their positions computed on every frame from the current scroll and zoom (via a simple string comparison), not just on `onChange`, so they never lag or get stuck.

## Consequences
- Notes do not update live yet; updates appear on page reload. Live updates will arrive with realtime in Phase 2.
- Copy/paste or duplicating an element assigns it a new ID, so linked notes do not carry over to the copy.

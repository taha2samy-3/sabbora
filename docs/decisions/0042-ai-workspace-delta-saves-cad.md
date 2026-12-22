# 0042: AI workspace: folders and rules, delta saves, CAD tools, checkpoints, search

- **Status:** Accepted. Recorded after the fact for PR #3 (`f383dcc`) and PR #4 (`5848c1e`).
- **Date:** 2026-12-21
- **Phase:** P3.7 (MCP), with parts of P3.3 (versions) and P1 (performance)

## Context
- The MCP server ([ADR 0034](0034-mcp-and-tokens.md), [ADR 0039](0039-mcp-layout-and-prompts.md)) could draw, but it didn't know where boards belong, couldn't undo a big edit, and couldn't check its own layout.
- Saving sent the whole board every time, which was slow on big boards.

## Decision
- **Workspace hierarchy over MCP:**
  - `list_spaces`, `list_folders`, `get_workspace_tree`.
  - `create_folder` with nested paths, like `mkdir -p`.
  - `rename_folder`, `rename_board`, `move_item`.
  - `create_board` takes `folder_path`, and `list_boards` and `get_board` return each board's full location.
- **Folder rules:**
  - A folder can hold design rules (Markdown) and style defaults (colors, direction, look, scale): `get_folder_context` and `set_folder_context`.
  - These are stored on `collections.rules_md` and `collections.style_defaults`, and the AI follows them on every board inside.
- **Trash:** `list_trash` and `restore_item` for soft-deleted boards and folders.
- **Token scope limits:** `api_tokens.allowed_space_ids`, `allowed_collection_ids` and `allowed_scene_ids` restrict a token to part of the person's access. They are enforced everywhere since [ADR 0040](0040-review-fixes-token-scope-and-saves.md).
- **Search, backlinks and graph:**
  - The `scene_search_index` table indexes titles, text, Markdown and notes, in Arabic and English: `search_content`.
  - The `scene_links` table holds links between boards and elements: `get_backlinks` and `get_graph`.
- **Checkpoints:**
  - `scene_versions` (manual, auto or AI): `create_checkpoint`, `list_versions`, `restore_version`. A restore takes a safety backup first.
  - `apply_board_ops` runs many changes as one transaction, with an optional checkpoint and `dry_run`.
- **CAD tools:**
  - `inspect_layout` audits a board: overlaps, cramped or overflowing text, and tall, narrow Markdown.
  - `measure_markdown` compares wrap widths. Text metrics come from real font tables for Excalifont, Nunito and Comic Shanns.
  - `align_and_distribute`, `resolve_overlaps` (keeps locked elements and the user's own elements fixed, and reroutes bound arrows), `add_dimension_line`, `create_frame`.
  - Logical layers stored in `customData.sabbora.layer`: `list_layers` and `manage_layer`.
  - Built-in templates: `list_templates` and `apply_template` (system design, flowchart, ERD, sequence, retro, floor plan).
- **SVG and images:**
  - `add_svg` places raw SVG markup after strict validation: no scripts, no external references.
  - `list_images` and `place_image` reuse an uploaded file without uploading it again.
- **Markdown in and out:** `export_board_markdown` (frames become headings) and `import_markdown` (a document split by headings into blocks).
- **AI write queue:** writes to one board run one at a time. People can pause AI edits on a board (`/api/scenes/<id>/ai-control`, `get_queue_status`), and the editor shows whether the AI is active or paused.
- **Delta saves:** the editor sends only the elements that changed since the last save, and the server merges them by version. Since ADR 0040, a z-order change still sends the full list.
- **Realtime catch-up (PR #4):** when a socket connects, the editor fetches the elements saved since its copy was loaded, so edits that happened while it reconnected aren't missed.

## Consequences
- The AI can file boards properly, follow team rules, check and fix its own layout, and undo big edits.
- Big boards save faster.
- Migration `0006_ai_workspace_features` adds the tables and columns.
- A follow-up review found 17 problems in this work, all fixed in [ADR 0040](0040-review-fixes-token-scope-and-saves.md).

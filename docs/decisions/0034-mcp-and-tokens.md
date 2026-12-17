# 0034: MCP server and personal access tokens

- **Status:** Accepted
- **Date:** 2026-12-17

## Context
AI assistants (Claude Code, Claude Desktop, or any MCP client) need to access Sabbora to draw, edit, upload images, write Markdown with Mermaid and PlantUML, and use links and notes—all without opening a browser, and under the exact permissions of the user invoking them.

## Decision
- **Personal access tokens:**
  - Created from `/account`: a name, `read` or `write` scope, and an expiration (up to `API_TOKEN_MAX_DAYS`, default 90 days).
  - Formatted as `sab_…`, displayed once at creation, with only the hash stored.
  - Revocable at any time, with last-used timestamp tracked.
  - Creation and revocation are recorded in the audit log.
- **Tokens act as the user:** every tool runs full `sceneAccess` checks ([ADR 0030](0030-sharing-and-groups.md)).
  - Inaccessible boards return "not found".
  - Commenters can only add notes.
  - A `read` token cannot mutate anything.
- **`/api/mcp`:** Streamable HTTP using the MCP TypeScript SDK, stateless with JSON responses. Each request instantiates a fresh server bound to the token's user, so any web instance can serve it.
- **Tools:**
  - `whoami`
  - `list_boards` and `create_board`
  - `get_board`: all elements with ID, position, text, label, Markdown, and arrow bindings.
  - `add_shapes`: labeled shapes and arrows bound to shapes that move with them.
  - `update_elements` and `delete_elements`
  - `add_markdown` and `add_diagram` (Mermaid and PlantUML)
  - `upload_image`: base64, using the same upload validation as the editor.
  - `add_note`, `get_link`, and `get_board_image`
- **Writing:**
  - Elements are constructed on the server with all Excalidraw 0.18 fields, placed on top (fractional index after the last element).
  - Merged via the same `mergeIntoScene` used by autosave.
  - Published on Valkey (`sab:scene-elements`), and the realtime server broadcasts them to open clients as a peer `sync`.
- **Markdown blocks render in the browser:**
  - The server cannot render Markdown and Mermaid because they require a DOM and font measurement.
  - The block is written with `customData.pending`, and the first editor with the board open renders and saves the image.
  - Until someone opens the board, the block appears as an empty placeholder.

## Alternatives
- **Server-side rendering with a headless browser:** the image would be ready immediately, but it requires Chromium in the image (hundreds of MB) and a worker. We can add this later with `apps/worker` (P1.5).
- **OAuth for MCP clients:** better than copy-pasted tokens, but significantly larger in scope and requires an authorization server. Personal access tokens work with every client today.
- **Local stdio server:** would require every user to install a package. An HTTP endpoint works anywhere with just a URL and token.

## Consequences
- Anyone holding a valid token can do everything its owner can. That is why expiration is bounded, read-only scope is supported, and tokens can be revoked.
- Markdown written by an assistant does not appear as a rendered image until someone opens the board.
- `get_board_image` returns the latest browser-saved thumbnail, which may lag behind the newest edits.

> Spatial awareness (boxes, `at`, `add_explanation`) and workflow prompts: see [ADR 0039](0039-mcp-layout-and-prompts.md).

# 0039: MCP knows the board's space, and ships drawing workflows as prompts

- **Status:** Accepted
- **Date:** 2026-12-17
- **Phase:** P3.7, extends [ADR 0034](0034-mcp-and-tokens.md), implemented in PR #3

## Context
An AI drawing through MCP ([ADR 0034](0034-mcp-and-tokens.md)) drew blind:
- It did not know how big things are, where the board's content ends, or what is near what. New work landed on top of old work, or far away from what it was about.
- Markdown blocks got a fixed guessed height, so anything placed below them overlapped once the browser rendered them.
- Explaining a point with a drawing beside it (the most common ask) took many calls and a lot of hand arithmetic for coordinates.

## Decision
- **Every answer carries geometry** (`apps/web/src/lib/mcp/layout.ts`, unit tested):
  - `get_board` returns `space`: `empty`, the content `bounds`, and `free.right` / `free.below` spots. `area` limits the elements to one region of a big board.
  - Tools that add things answer with each element's box (`x, y, width, height`). `add_shapes` also returns the `group` box.
  - `get_board_image` adds the bounds the picture covers, so a spot in the picture maps back to board coordinates.
  - Boxes of arrows, lines and freedraw come from their points; a shape's label counts as its container.
- **Placement by relation, not coordinates:** `add_shapes`, `add_markdown`, `add_diagram` and `upload_image` accept `at: { beside: <element id>, side: right|left|below|above, gap }` instead of `x, y`.
  - `findSpot` aligns the new box with the element and slides it past anything in the way (down for right/left, right for below/above). With no reference it goes right of all content; an empty board starts at 0,0.
  - `add_shapes` moves the whole group together, keeping its relative layout and arrow points.
- **`add_explanation`:** a Markdown block in the nearest free spot beside an element, with a dashed, bound arrow from the block to it (a label resolves to its shape). One call per "point + drawing" pair.
- **Better height estimate for Markdown:** `estimateMarkdownHeight` accounts for wrapping, headings, lists, code, tables, diagrams and images. The browser still replaces it with the real size when it renders the block.
- **Workflows as MCP prompts ("skills"):** `explain_with_drawings`, `draw_architecture` and `review_board`. Clients list them (e.g. as slash commands); each spells out the steps, spacing and colors to use with the tools above. The server instructions mention them too.

## Alternatives
- **Server-side auto-layout of the whole board (dagre/ELK):** would move the user's own work and fight manual edits. Kept to placing new things only.
- **Render-accurate Markdown sizes on the server:** needs a headless browser or a full text layout engine in the API path. The estimate plus the browser's correction is enough to avoid overlaps.
- **Only documenting coordinates in the instructions:** the AI still has to keep a mental map across calls; returned boxes and `at` remove that burden.

## Consequences
- Fewer calls and no overlaps for the common "explain with drawings" flow.
- Estimated Markdown heights can still be off until a browser opens the board; tools say so in their answer.
- Covered by `layout.test.ts` and the "MCP knows the space" test in `e2e/mcp.spec.ts` (CI).

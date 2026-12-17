# 0026: Markdown blocks: SVG rendered from browser layout, with source stored in customData

- **Status:** Accepted (outcome of spike P1.6)
- **Date:** 2026-12-16

## Context
[Spec 00](../specs/00-rich-blocks.md) decided that Markdown is displayed as an image element backed by an SVG without `foreignObject`, leaving the HTML-to-SVG conversion method to a spike. The user also requested:
- A per-text toggle between Plain and Markdown, with a suggestion when text looks like Markdown.
- Lossless switching between the two.
- Control over text direction, while keeping code always left-to-right.

## Decision
- **Conversion to SVG via a custom serializer** ([render.ts](../../packages/rich-blocks/src/render.ts)):
  - The browser lays out the HTML in a hidden container at the block's width.
  - We then copy the laid-out result into plain SVG: each word becomes a `<text>` at the exact coordinates computed by the browser, which positions RTL and mixed-direction text accurately. Backgrounds, borders, and checkboxes become `rect` and `path` elements.
  - `dom-to-svg` was rejected because it is unmaintained, and Satori was rejected because it uses a different layout engine and makes it hard to extract link coordinates.
- **Pipeline:**
  1. unified: `remark-gfm` and `remark-breaks`.
  2. `rehype-sanitize` with the GitHub allowlist; raw HTML is stripped.
  3. Our own plugin sets `dir` on every block, always sets `dir="ltr"` on code, and emits list bullets and numbers as text.
- **Fonts inside the SVG** as base64: Excalifont for Latin, the Arabic font when Arabic is present ([ADR 0025](0025-arabic-font.md)), and Cascadia when code is present. No subsetting yet.
- **The element:** an `image` element with `customData = {kind:"rich-block", engine:"markdown", source, options:{width, fontSize, color, look, dir}, render:{width, height, hotspots}}`, where `fileId` is the hash of the SVG. The file is uploaded through the same pipeline as images and passes the same SVG validation checks ([ADR 0023](0023-image-upload-validation.md)). To prevent user text from tripping those checks, we encode `= : @ (` inside `<text>` elements.
- **Lossless switching between Plain and Markdown:** when switching back to Plain, the text remains the raw Markdown source as-is. This differs from [spec 01](../specs/01-markdown.md) §2.1, which stripped formatting, and was changed at the user's request.
- **Suggestion:** when text looks like Markdown, the Markdown button is highlighted and displays "Looks like Markdown". Conversion only happens when the user clicks it—never automatically.
- **UI:**
  - A bar above the selected element: Plain/Markdown, direction (Auto/RTL/LTR), look (Hand/Clean), and Edit.
  - Double-click or Enter opens a textarea to edit; Esc or Ctrl+Enter saves.
  - Resizing the width reflows the block's text to the new width.
  - Ctrl+click on a link opens it.

## Consequences
- Export, thumbnails, dark mode, undo, and z-order all work without forking Excalidraw.
- Each block embeds the fonts it uses: ~35KB for Latin only, and more when Arabic and code are included. We will add subsetting later.
- Rendering happens in the browser only. Server-side rendering (Playwright worker) will come later.
- Not yet implemented: code syntax highlighting (Shiki), clickable checkboxes, paste suggestions, CodeMirror, and card styles.

## Addendum: Height control
- Excalidraw locks the aspect ratio of any image unless Shift is held. Since a Markdown block is text, we inverted this behavior for Markdown blocks only: dragging from the side changes width only and reflows the text, dragging from the top or bottom fixes the height, and holding Shift preserves the aspect ratio. This is implemented by flipping `shiftKey` on `pointermove` while the block is being resized.
- When height is fixed (`options.height`) and the content overflows, the SVG clips the overflow and shows "⋯" at the bottom, and clipped links are not clickable. A **Fit height** button resets the height to match the content.

## Addendum: Clickable checkboxes (P1.14)
- Each checkbox is recorded as a hotspot of type `task` with its index in the document. `toggleTask(source, index)` locates the matching task in the source using GFM rules: it ignores code fences and supports `-`, `*`, `+`, ordered lists, blockquotes, and nesting.
- **In a block:** a regular click when the block is selected, or Ctrl/Cmd+click at any time. The first click on an unselected block only selects it so dragging continues to work normally.
- **In notes:** only editors can toggle checkboxes. The change renders immediately, then saves via PATCH; if the save fails, it reverts.

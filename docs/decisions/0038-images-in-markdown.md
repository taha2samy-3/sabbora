# 0038: Images in Markdown

- **Status:** Accepted
- **Date:** 2026-12-17
- **Phase:** P1.6 / P1.13, implemented in PR #3

## Context
`![](…)` inside Markdown blocks and notes did not work properly:
- **Blocks** render as SVG ([ADR 0026](0026-markdown-blocks.md)), and an SVG inside an `<img>` cannot load external resources.
- **Notes** render as regular HTML, meaning any third-party image URL would be fetched by the browser as soon as the note opened—leaking who opened the board and when, and failing in air-gapped environments ([ADR 0022](0022-self-hosted-editor-assets.md)).

## Decision
- **Only board images are rendered:** `/api/scenes/<id>/files/<fileId>`, or the full same-origin URL in that format.
  - These are the same files placed on the canvas: they pass type and SVG validation ([ADR 0023](0023-image-upload-validation.md)) and are gated by board permissions.
  - Implemented in `boardImagePath` (`packages/rich-blocks/src/images.ts`) with unit tests.
- **All other images are stripped during sanitization:** `rehypeImages` runs after `rehype-sanitize` and replaces them with `[image: alt]`. The browser never sees or requests external image URLs in either blocks or notes.
- **In blocks:** images are fetched via same-origin `fetch`, drawn onto a canvas, and embedded in the SVG as a data URL inside `<image>`.
  - **Why a canvas?** Board SVGs only allow `data:image/(png|jpeg|gif|webp)`, so SVG and AVIF must be rasterized. It also caps resolution at 2× display size—sharp when zoomed in without bloating the block to megabytes.
  - JPEGs stay JPEG (0.9 quality); everything else becomes PNG. Fetched images are cached by path and width so typing in the block does not re-fetch them.
- **In notes:** `<img>` stays regular HTML (`loading="lazy"`, constrained to note width), since the URL is guaranteed to be a board file.
- **Pasting or dropping an image** into a block or note editor:
  - Inserts a placeholder immediately, uploads the image as a board file (`fileId` = SHA-1), and replaces the placeholder with `![name](path)`.
  - On upload failure, the error reason replaces the placeholder.
  - Uploading requires `edit` permission (same files route); commenters can only paste plain text.
- **MCP:** `upload_image` returns both `path` and `markdown`. Setting `place: false` uploads the image without placing it on the canvas, so an AI can embed it inside Markdown.

## Alternatives
- **Loading arbitrary external images:** leaks board viewers to third-party servers, cannot be embedded in block SVGs without CORS, and breaks air-gapped installs.
- **Server-side proxy for external images:** opens an SSRF surface and requires rate limits and caching. Could be added later as an admin-configured option.
- **Allowing `data:` URIs in Markdown source:** would bloat Markdown sources to megabytes, slowing down diffs and realtime sync.

## Consequences
- To include an image from the web, users must download and upload it to the board. This is intentional.
- A block containing an image grows by the size of the downscaled image (typically tens or hundreds of KB); the 10MB file limit still applies.
- The image inside a block is a snapshot captured at render time; if the underlying file is deleted, the block retains its embedded copy until re-rendered.

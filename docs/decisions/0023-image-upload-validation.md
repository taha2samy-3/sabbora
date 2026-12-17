# 0023: Uploaded image validation: true file type, and safe SVG (reject rather than sanitize)

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
Users upload images to boards, including **SVG**. SVG is an XML format and can contain scripts, event handlers, and external links that track whoever opens it.

## Decision
- **Allowed types:** PNG, JPEG, GIF, WebP, AVIF, and SVG.
- **The server reads the leading bytes of the file** (magic bytes) and rejects any file whose actual type differs from its declared type. For example, an HTML page renamed to `.png` is rejected.
- **SVGs are rejected** if they contain any of the following:
  - `<script>`, `<foreignObject>`, `iframe`, `embed`, or `object`.
  - Attributes starting with `on*` (event handlers).
  - `javascript:` URLs or XML entities.
  - `@import`, `url(http…)`, or `href` pointing outside the file. Only internal `#id` references and embedded `data:` images are allowed.
- **Reject instead of sanitize:** Sanitization breaks drawings in unpredictable ways and requires a heavy server-side DOM parser. Standard Figma and Illustrator exports pass (covered by tests).
- **In the editor:** A rejected image is removed from the board, a message explaining the reason is shown, and saving continues normally.
- **Second layer of defense:** Files are served from the server with `Content-Disposition: attachment` and `CSP: sandbox` ([0020](0020-seaweedfs-proxied-files.md)).
- **Size:** Excalidraw itself caps images at 4MB and downscales large images to ~1440px, and the server enforces a 10MB limit.

## Consequences
Some rare legitimate SVGs will be rejected, such as those relying on external fonts. The error message explains why, and the user can convert them to PNG.

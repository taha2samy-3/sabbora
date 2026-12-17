# 0028: Diagrams in Markdown: Mermaid in the browser and PlantUML on self-hosted Kroki

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
The user wants any ` ```mermaid ` or ` ```plantuml ` code fence inside Markdown (both board blocks and notes) to render as a diagram rather than raw code. PlantUML requires Java, so it must run on a server. We cannot use `kroki.io` or `plantuml.com` because company data would leave the network ([spec 03](../specs/03-diagrams.md) §6).

## Decision
- **Mermaid in the browser** (`mermaid` 12). Lazy-loaded on first use, with diagrams rendered sequentially.
  - Configuration: `securityLevel: strict`, `htmlLabels: false` (so no `<foreignObject>`), and `deterministicIds`.
  - Look is inherited from the block: Hand → `handDrawn`, Clean → `classic`. The font matches the block's font.
  - Any color is converted to hex before reaching Mermaid, since it does not understand `lab()` colors produced by Tailwind.
- **PlantUML on our self-hosted Kroki:**
  - A `kroki` container on the internal network only (`internal: true`), with no internet access.
  - `KROKI_SAFE_MODE=secure`, so `!include` for local files or URLs cannot read anything.
  - The image is pinned by digest because it has no versioned tag.
- **API:** `POST /api/scenes/{id}/diagrams` accepting `{ engine, source, look }`.
  - The client never talks to Kroki directly.
  - Anyone who can open the board can call it—not just editors—because viewers read notes containing diagrams.
  - Limits: source up to 50KB, 5-second timeout, returned SVG up to 2MB, and 60 diagrams per minute per user.
  - The server rejects any SVG containing `script`, `foreignObject`, `on*=`, `javascript:`, or `<!ENTITY`.
  - This differs from the spec (`/api/blocks/render`): the route is scoped under the board so authorization is derived directly from the board.
- **Client-side sanitization:** every SVG, from Mermaid or Kroki, is parsed and re-emitted through our own serializer.
  - Strips `script`, `foreignObject`, `iframe`, `embed`, `object`, `audio`, `video`, `image`, comments, processing instructions, any `on*` attribute, and any link not starting with `#`.
  - Escapes text and attribute values so the SVG passes upload validation ([ADR 0023](0023-image-upload-validation.md)).
- **Diagram placement:**
  - **In a block:** the diagram is embedded as a nested `<svg>` inside the block's SVG and scaled down if wider than the block. A new block containing a diagram starts at width 720.
  - **In notes:** the diagram renders as an `<img>` with a data URL, so nothing inside it can execute.
- **Generate menu:** includes "PlantUML diagram" after "Mermaid to Excalidraw". Excalidraw has no extension slot for custom items (its `TTDDialogTrigger` opens the AI dialog), so we clone the Mermaid menu item to match its styling and insert it via the DOM. Clicking it opens the Markdown editor with a template.
- **On error:** a red error message appears above the code ("Mermaid: …" or "PlantUML: …"), and the code remains visible.

## Consequences
- Markdown blocks are saved as images, so viewers see them without calling Kroki.
- Notes render per viewer: there is an in-memory cache in the browser, and the server serves cached results from Valkey (30-day TTL, keyed by hash of `engine`, `look`, and `source`). A permanent S3 cache is unnecessary for now.
- The rate limit counter in Valkey is shared across all instances, falling back to in-memory if Valkey is unavailable.
- PlantUML measures text with server fonts while the browser renders with its `sans-serif` font, so widths may differ slightly.
- If Kroki is down, the block displays "PlantUML: the diagram server is not reachable" alongside the code, while Mermaid continues working normally.

## Addendum: Math equations
- `remark-math` converts `$…$`, `$$…$$`, and ` ```math ` to `code.language-math`. Inline outside `pre` stays inline; inside `pre` becomes a block.
- **GitHub rule:** if there is a space immediately inside the dollar signs, the text stays plain text. So "costs \$5 and \$10" is not parsed as math.
- **MathJax 4** (`@mathjax/src` with the `mathjax-newcm` font):
  - SVG output with `fontCache: none`, meaning pure paths with no `<use>` references or external fonts.
  - `linebreaks.inline: false`, so each equation produces a single SVG.
  - Rare glyphs load via `mathjax.asyncLoad`, restricted to filenames under the font's `svg/dynamic` directory.
- Equations pass through the same sanitizer/serializer as diagrams. `data-*` attributes (which contain a copy of the TeX) are stripped, and `currentColor` is replaced with the text color.
- **In a block:** inline uses a `span`, block uses a centered `div`. Dimensions are in `ex` so they scale with the font size.
- **In notes:** `<img>` with a data URL.

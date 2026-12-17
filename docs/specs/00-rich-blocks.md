# Spec 00: Rich Blocks (Shared Foundation)

**Status:** Draft · **Depended on by:** [01-markdown](01-markdown.md), [02-links](02-links.md), [03-diagrams](03-diagrams.md)

## 1. Problem

We want users to write Markdown and embed Mermaid (and other) diagrams inside a board. Excalidraw's native text element won't work for this:

- It renders onto `<canvas>` with `fillText` line by line, using a single font, size, and color for the entire element.
- It does not support inline bold, tables, code highlighting, or multiple links.
- Modifying its renderer would require **forking** Excalidraw and continuously merging with upstream, which is very costly.

## 2. Solution: Rich Block

Introduce a single logical element type called a **Rich Block** that:
1. Holds a **text source** (Markdown, Mermaid, DOT, etc.).
2. Renders to **SVG** via an engine.
3. Displays on the canvas as a standard Excalidraw **`image` element**, with the source stored in `customData`.

### Why an `image` element?

| Advantage | Explanation |
|---|---|
| No fork | We use Excalidraw as-is |
| Exports work | PNG, SVG, and clipboard output render accurately |
| z-order, rotate, group, and frames | Everything works because it's a standard element |
| Crisp zoom | SVG, so no pixelation |
| Collab | The element and file sync through the existing pipeline |
| Portability | Opening the `.excalidraw` file in any other Excalidraw instance still displays the image (without editing) |

### Rejected Alternatives

| Alternative | Why it was rejected |
|---|---|
| Forking the text renderer | High maintenance cost, and still wouldn't support tables or diagrams |
| `embeddable` element with `renderEmbeddable` (real DOM over canvas) | Does not appear in exports, breaks z-order with other elements, and performs poorly with dozens of blocks. **We will only use it as an overlay during editing** (§6) |
| SVG with `<foreignObject>` | Taints the canvas in Safari, causing exports to fail |

## 3. Scene Representation

```ts
// element.type === "image"
// element.customData:
type RichBlockData = {
  kind: "rich-block";
  v: 1;                          // schema version
  engine: EngineId;              // "markdown" | "mermaid" | "graphviz" | "plantuml" | "d2" | "math" | "vega-lite" | ...
  source: string;                // original text written by the user
  options: {
    theme: "auto" | "light" | "dark";
    look: "hand-drawn" | "clean";
    card: "none" | "card" | "sticky";
    background?: string;         // from Excalidraw's palette
    layoutWidth: number;         // width used for layout (CSS px)
    scaleMode: "reflow" | "scale";
    // + engine-specific options (e.g., mermaid.look)
  };
  render: {
    engineVersion: string;       // so we know when to re-render after an upgrade
    inputHash: string;           // sha256(engine + source + options + engineVersion + theme)
    width: number;               // dimensions of the resulting SVG
    height: number;
    hotspots: Hotspot[];         // §5
    error?: { message: string; line?: number };
  };
};
```

- The `fileId` of the image element = `inputHash`. Same content = same file, so there is no duplication in S3.
- Maximum `source` size: **100 KB** for Markdown and **50 KB** for diagrams (configurable via org policy).

## 4. Render Pipeline

```mermaid
flowchart LR
  A[source + options] --> B{cache hit?\ninputHash}
  B -- yes --> Z[update element.fileId]
  B -- no --> C[engine.render]
  C --> D[SVG + hotspots]
  D --> E[inline fonts & images\nsubset fonts]
  E --> F[sanitize\nDOMPurify svg profile]
  F --> G[upload file\nS3 presigned]
  G --> Z
  Z --> H[Excalidraw addFiles + updateScene]
```

### Key Notes
1. **Fonts must be inlined inside the SVG.** An SVG rendered as an image (`<img>` or `drawImage`) **cannot load any external resources**, neither fonts nor images. We must embed `@font-face` as base64 using a **subset** of the font containing only the used glyphs (harfbuzz wasm or `subset-font`). Excalidraw itself does this for SVG export.
2. **Images inside Markdown** must also be converted to data URIs before being embedded in the SVG.
3. **Sanitize** every SVG before upload, even when produced by our own engine: strip `<script>`, `on*`, `<foreignObject>`, and `href="javascript:"`.
4. **Debounce:** Rendering runs 300–400ms after the last edit; while typing, we only render the live preview inside the editor overlay.
5. **Who renders?** The client that commits the edit. Other clients receive the new `fileId` and simply fetch the file.

### Layout: HTML to SVG without `foreignObject`
Engines that output HTML (such as Markdown) require real layout. Approach:
1. Render the HTML in a hidden offscreen container at `layoutWidth`.
2. Measure hotspot positions using `getBoundingClientRect`.
3. Convert the DOM to pure SVG (`text`, `rect`, `path`).

> ⚠️ **Spike needed (1 week):** Compare 3 approaches for step 3:
> - `dom-to-svg`: uses browser layout, so accuracy is high, though the library is not frequently updated.
> - **Satori**: CSS subset, requires its own layout engine, and extracting hotspot coordinates is difficult.
> - Custom serializer for the bounded set of Markdown elements (`p`, `h`, `li`, `table`, `code`, `img`).
>
> Success criteria: render 2KB of Markdown in < 150ms, with matching exports across Chrome, Safari, and Firefox.

### Server-Side Rendering
The worker (BullMQ) runs **the same package** inside headless Chromium (Playwright) for:
- Thumbnails and exports without requiring the user to open the board.
- Bulk re-rendering after an engine upgrade.
- Public API (rendering without a browser).

## 5. Hotspots (Clickable Regions)

An SVG displayed as an image is not interactive, so we store a map of clickable regions:

```ts
type Hotspot = {
  type: "link" | "checkbox" | "mention" | "details" | "copy-code" | "footnote";
  rect: { x: number; y: number; w: number; h: number }; // in SVG coordinates
  href?: string;              // for link and mention
  sourceRange?: [number, number]; // position in source (for checkbox and details)
  label?: string;             // for accessibility
};
```

**Hit-test:** In `onPointerDown` and `onPointerMove`, transform the pointer coordinates from scene space to SVG space:
1. Subtract `element.x` and `element.y`.
2. Rotate by `-element.angle` around the center.
3. Multiply by `render.width / element.width`.
4. Check whether the point falls inside any `rect`.

**Behavior:**
| Mode | Hover | Click |
|---|---|---|
| View mode | pointer cursor + tooltip | trigger hotspot |
| Edit mode | pointer cursor + tooltip | Ctrl/Cmd + click = trigger, plain click = select (same as Excalidraw links) |

**Accessibility:** When the block is selected, we mount a transparent DOM layer over it containing real `<a>` and `<input type=checkbox>` elements for screen readers and Tab navigation.

## 6. Edit Mode

- **Double-clicking** the block or pressing `Enter` while selected opens an **overlay** positioned over the element on the canvas.
- The overlay hosts **CodeMirror 6** with the engine's syntax highlighting, and offers 3 modes: `Source`, `Split`, and `Preview`.
- The overlay preview is live HTML (fast); SVG generation happens only on commit.
- `Esc` or clicking outside = commit; `Ctrl+Z` inside the editor = text undo.
- Draft source is saved in `localStorage` until commit (in case the page closes).
- If the overlay becomes narrower than 320px (zoomed out), it opens as a **side panel** instead of floating over the element.

## 7. Resize

| Action | Result |
|---|---|
| Drag any edge or corner (default `reflow`) | `layoutWidth = element.width`, re-render, and height recalculates automatically |
| Drag with `Alt` or `scaleMode = "scale"` | Scale the image proportionally without re-laying out |

During dragging, we display the existing image stretched, and re-render on `pointerup`. We need to verify during the spike whether Excalidraw allows changing an image's aspect ratio, or whether we need an override in `onChange`.

## 8. Collaboration

- **Phase 1:** Last-writer-wins at the element level (Excalidraw's `reconcileElements`), plus:
  - **Soft lock:** When someone opens the editor, we broadcast presence `editing: elementId`. Others see "Sara is editing..." and their editor opens read-only with an "Edit anyway" button.
  - **Conflict check:** If `element.version` changed since you opened the editor, show a diff between your version and the current version so you can choose.
- **Later phase:** True real-time collaborative editing inside the block using Yjs `Y.Text` (CodeMirror has a ready-made binding `y-codemirror.next`).

## 9. Theme (Light/Dark)

- `theme: "auto"` follows the board's theme. Rendering is done for the active theme and cached; when someone switches to the other theme, it renders lazily.
- ⚠️ **Spike:** Verify how Excalidraw's dark mode affects `image` elements (it applies an invert filter on the canvas). We may need to intentionally render "inverted" or add an exception.

## 10. Engine Registry

```ts
interface BlockEngine<Opts = unknown> {
  id: EngineId;
  label: string;
  version: string;
  runsOn: "client" | "server";        // server = via /api/blocks/render (e.g., Kroki)
  load(): Promise<void>;              // lazy import (mermaid is heavy > 1MB)
  detect?(text: string): number;      // confidence 0..1, for paste detection
  render(input: { source: string; options: Opts; theme: "light" | "dark"; width: number })
    : Promise<{ svg: string; width: number; height: number; hotspots: Hotspot[] }>;
  toNative?(source: string): Promise<ExcalidrawElementSkeleton[]>; // "Convert to shapes"
  editor: { language: LanguageSupport; snippets?: Snippet[]; templates?: Template[] };
}
```

Adding a new engine = registering it in the registry, without touching the canvas or collaboration layer.

## 11. Package Structure

```
packages/
  rich-blocks/   # types, registry, hit-test, overlay editor, render queue, and cache
  markdown/      # markdown engine (unified pipeline), runs on both client and server
  diagrams/      # diagram engines (mermaid, graphviz, math, and kroki client)
apps/
  web/           # integrates rich-blocks with Excalidraw
  worker/        # server-side render (Playwright)
  kroki/         # docker config only (self-hosted)
```

## 12. Acceptance Criteria
- [ ] A Rich Block can be created, edited, moved, rotated, grouped, deleted, and undone like any other element.
- [ ] PNG and SVG exports match what is on screen in Chrome, Safari, and Firefox.
- [ ] Opening an `.excalidraw` file containing Rich Blocks on excalidraw.com displays the images.
- [ ] An edit by one user reaches other users in under 1 second after commit.
- [ ] Hotspots work accurately after rotate, resize, and zoom.
- [ ] No SVG is ever stored without sanitization (unit-tested against malicious payloads).

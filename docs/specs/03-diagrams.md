# Spec 03: Diagrams as Code (Mermaid & More)

**Status:** Draft · **Built on:** [00-rich-blocks](00-rich-blocks.md) · **Related:** [01-markdown](01-markdown.md) (fenced code)

## 1. Goal

Allow users to write diagrams as **text** (Mermaid, PlantUML, DOT, etc.) and render them inside a board. Users can come back and edit the source, or convert the diagram into native Excalidraw shapes to edit by hand.

## 2. Two Insertion Modes

| | **Live Diagram** (default) | **Convert to Shapes** |
|---|---|---|
| Representation | Rich Block (SVG image + source) | Native Excalidraw elements (rectangles, arrows, text) |
| Editing | Via source | By hand like any drawing |
| Source | Preserved | Preserved in the enclosing frame (§5.3), though manual edits diverge from it |
| Appearance | Engine's own style (with hand-drawn option) | Native Excalidraw style |
| Supported by | All engines | Mermaid (flowchart full; sequence & class partial), Graphviz (later) |

Users can convert from Live to Shapes at any time (context menu → "Convert to shapes").

## 3. Supported Engines

| Engine | Examples | Where it renders | Native conversion | Phase |
|---|---|---|---|---|
| **Mermaid** | flowchart, sequence, class, state, ER, gantt, pie, mindmap, timeline, journey, gitGraph, quadrant, sankey, xychart, block, architecture, kanban | Client (`mermaid`) | ✅ flowchart, ⚠️ sequence & class (partial), others as image | **D1** |
| **Math (LaTeX)** | `\int_0^1 f(x)dx` | Client (MathJax SVG) | ❌ | **D1** |
| **Graphviz (DOT)** | `digraph { a -> b }` | Client (`@hpcc-js/wasm-graphviz` in Web Worker) | 🔜 from JSON layout (`-Tjson`) | **D2** |
| **PlantUML** (+ C4) | `@startuml ... @enduml` | Server (Kroki, self-hosted: start with PlantUML standalone) | ❌ | **D1** (prioritized per user request) |
| **D2** | `a -> b: label` | Server (Kroki). Evaluate wasm build if available and stable | ❌ | **D2** |
| **Vega-Lite** (charts) | JSON spec + data | Client (`vega` → SVG) | ❌ | **D3** |
| **BPMN** | XML | Server (Kroki) | ❌ | **D3** |
| **Structurizr** | DSL | Server (Kroki) | ❌ | **D3** |
| **DBML** (DB schema) | `Table users {...}` | Server (Kroki) | ❌ | **D3** |
| **WaveDrom**, **Ditaa**, **Svgbob**, **Nomnoml**, **Pikchr**, **TikZ** | | Server (Kroki) | ❌ | **D3** (enabled per org) |

**Rule of thumb:** Anything that can run in the browser runs there (faster, and no data leaves the client). Anything requiring Java or native binaries goes to **self-hosted Kroki**.

## 4. UX

### 4.1 Insertion
| Method | Details |
|---|---|
| Toolbar | "Diagram" button opens the dialog |
| Slash command | `/mermaid`, `/plantuml`, `/dot`, `/math`, `/chart`, etc. |
| Paste detection | ```` ```mermaid ````, `graph TD`, `flowchart`, `sequenceDiagram`, `@startuml`, `digraph`, `$$` → toast: **"Insert as diagram"** / **"Convert to shapes"** / **"Paste as text"** |
| Drag & drop | `.mmd`, `.mermaid`, `.puml`, `.plantuml`, `.dot`, `.gv`, `.d2`, `.bpmn`, `.dbml` |
| Inside Markdown | ```` ```mermaid ```` and other fences render inline ([01-markdown](01-markdown.md) §3.2) |
| AI | "Describe a diagram" → diagram (§9) |

### 4.2 Diagram Dialog / Editor
```
┌───────────────────────────────────────────────────────────────┐
│ Engine: [Mermaid ▾]   Look: [Hand-drawn ▾]  Theme: [Auto ▾]   │
├───────────────────────────┬───────────────────────────────────┤
│ flowchart LR              │                                   │
│   A[Login] --> B{Valid?}  │        ┌─────┐    ◇Valid?◇        │
│   B -- yes --> C[Home]    │        │Login│ ──▶       ──▶ Home │
│   B -- no --> A           │        └─────┘                    │
│                           │           live preview            │
├───────────────────────────┴───────────────────────────────────┤
│ ⚠ Line 3: Parse error ...         [Templates] [Insert] [Shapes]│
└───────────────────────────────────────────────────────────────┘
```
- **Templates gallery** for each engine (flowchart, sequence, ERD, C4, gantt, etc.).
- **Errors** highlighted with a red underline in CodeMirror and a clear error message.
- **Live preview** with 400ms debounce.

### 4.3 On the Canvas
- **Double-click** → editor overlay ([00-rich-blocks](00-rich-blocks.md) §6).
- **Context menu:** Edit source, Convert to shapes, Copy source, Copy as PNG/SVG, Change engine theme, Download source.
- **Error state:** If the latest edit has an error, **the last valid render stays visible** with a ⚠ badge. If there has never been a valid render, show a placeholder card with the error.

### 4.4 Look & Theme
- **Hand-drawn:** Mermaid v11 supports `look: "handDrawn"` (uses roughjs, matching Excalidraw's aesthetic) with Excalifont. Engines without this option use the font only.
- **Clean:** The engine's default appearance.
- **Theme:** Engine colors are derived from Excalidraw's palette (`themeVariables` in Mermaid, skinparams in PlantUML), supporting both light and dark modes.

## 5. Mermaid in Detail

### 5.1 Configuration
```ts
mermaid.initialize({
  startOnLoad: false,
  securityLevel: "strict",     // no click callbacks or HTML in labels
  htmlLabels: false,           // avoid <foreignObject> (taint + export)
  flowchart: { htmlLabels: false },
  deterministicIds: true,      // same source = same SVG
  maxTextSize: 50_000,
  maxEdges: 1_000,
  look: options.look === "hand-drawn" ? "handDrawn" : "classic",
  theme: "base",
  themeVariables: paletteFor(theme),
  fontFamily: fontFor(options.look),
});
```
- **Lazy load:** Mermaid is > 1MB, so it is loaded only on first use.
- Each render runs in a fresh **isolated container**, calling `initialize` before each render so global state does not leak between blocks.
- **`click` directive** with a URL: converted to a hotspot (link) after validation using the same rules as [02-links](02-links.md) §10. JS callbacks are rejected.
- **Accessibility:** `accTitle` and `accDescr` become alt text; if absent, a fallback description is generated.

### 5.2 Convert to Shapes
```ts
import { parseMermaidToExcalidraw } from "@excalidraw/mermaid-to-excalidraw";
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";

const { elements: skeleton, files } = await parseMermaidToExcalidraw(source, {
  themeVariables: { fontSize: "16px" },
});
const elements = convertToExcalidrawElements(skeleton);
```
- Diagram types not supported by the library fall back to an image (the library's own behavior), and we notify the user.

### 5.3 Preserving Source After Conversion
- Resulting elements are placed inside a **frame** named "Diagram", and `frame.customData` stores `{ engine, source, convertedAt }`.
- **"Regenerate from source"** on the frame re-runs the conversion, with a warning: "Manual edits will be lost".
- **"Convert back to Live diagram"** restores it as a Rich Block from the saved source.

## 6. Kroki (Server-Side Engines)

### 6.1 Deployment
```yaml
# infra/docker-compose.yml (excerpt)
kroki:
  image: yuzutech/kroki
  environment:
    KROKI_SAFE_MODE: secure          # blocks !include for files or URLs
    KROKI_MAX_URI_LENGTH: 65536
    KROKI_BPMN_HOST: kroki-bpmn
    KROKI_MERMAID_HOST: kroki-mermaid
  networks: [internal]               # not exposed externally
kroki-bpmn:
  image: yuzutech/kroki-bpmn
  networks: [internal]
```
- **Never use** public `kroki.io` or `plantuml.com`: company data must not leave the environment.
- The client **never talks to Kroki directly**. It calls `POST /api/blocks/render` on our API.

### 6.2 `POST /api/blocks/render`
| Step | Details |
|---|---|
| Auth | Session + edit permission on the board |
| Policy | Is the engine enabled for the org? |
| Limits | Source < 50KB, per-user and per-org rate limits, 5-second timeout |
| Cache | Keyed by `inputHash` in Redis (hot) and S3 (persistent) |
| Sanitize | DOMPurify (svg profile) on the server before returning |
| Response | `{ svg, width, height, hotspots: [] }` |

### 6.3 Self-Hosted Edition
Kroki is included in both the Helm chart and `docker-compose`, and admins can disable individual engines. If Kroki is not running, its engines appear disabled with an explanatory message.

## 7. Performance
| Metric | Target |
|---|---|
| First Mermaid render (including bundle load) | < 1.5s |
| Mermaid re-render (50 nodes) | < 300ms |
| Graphviz | Runs in a Web Worker; never blocks the UI |
| Board with 50 diagrams | Zero re-renders on open (all served from cache by `fileId`) |
| Kroki (cache miss) | < 2s p95 |

- Engines that require DOM (Mermaid) run in an offscreen container on the main thread, queued one render at a time.
- Engines that do not require DOM (Graphviz, Vega with `renderer: "none"` → `toSVG()`) run in a Web Worker.

## 8. Export
- **PNG / SVG:** Works out of the box (the diagram is an SVG image).
- **Copy / Download source:** With the engine's file extension (`.mmd`, `.puml`, etc.).
- **Export board → Markdown:** Diagrams export as fenced code blocks (`` ```mermaid ``), so they render natively on GitHub.

## 9. AI: Diagram Generation
1. User writes a prompt: "A login flow diagram with OTP".
2. Server calls **Claude API** (`claude-sonnet-5-5`) with a system prompt specifying the engine (Mermaid by default, or D2 / PlantUML if requested) and syntax rules.
3. Output is **validated by parsing** (`mermaid.parse`):
   - If there is an error, feed it back to Claude with the error message (max 2 retries).
4. Result opens in the Diagram Dialog **for review** before insertion.

**Extras:** "Explain this diagram", "Convert this sketch to Mermaid" (turns hand-drawn shapes into source), and "Add error handling to this flow".

**Data policy:** Org admins can disable AI completely, and all prompts are recorded in the audit log.

## 10. Security
- Every SVG (client or server) passes through **DOMPurify** before storage ([00-rich-blocks](00-rich-blocks.md) §4).
- Mermaid: `securityLevel: "strict"` and `htmlLabels: false`.
- Kroki: `KROKI_SAFE_MODE=secure`, internal network only, no outbound internet from the container.
- Graphviz: strip `image=` attributes before rendering so it cannot fetch files.
- Timeouts and size limits per engine (prevent DoS via huge graphs).
- Fuzz tests with malicious sources for every engine.

## 11. Phases

| Phase | Scope | Estimate |
|---|---|---|
| **D1** | Mermaid Live + Convert to shapes, Math, dialog & templates, paste & drag-and-drop, hand-drawn look | 2–3 weeks |
| **D2** | Graphviz (Worker), Kroki + PlantUML + D2, `/api/blocks/render`, org engine policies, AI generation | 2–3 weeks |
| **D3** | Vega-Lite, BPMN, Structurizr, DBML & remaining Kroki engines, Graphviz → shapes, "Sketch to Mermaid" | 2–3 weeks |

## 12. Acceptance Criteria
- [ ] All listed Mermaid diagram types render, and PNG/SVG exports match across Chrome, Safari, and Firefox.
- [ ] A 30-node flowchart converts to editable shapes, and "Regenerate" works.
- [ ] Invalid source → last valid render stays visible with a ⚠ badge.
- [ ] Zero requests are made to any external domain during rendering (verified by a CI network test).
- [ ] PlantUML with `!include http://...` is rejected.
- [ ] A board with 50 diagrams opens with zero re-renders.
- [ ] AI produces parse-valid Mermaid in ≥ 95% of 50 test prompts.

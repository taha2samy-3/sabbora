# Spec 01: Markdown & GitHub Flavored Markdown

**Status:** Draft · **Built on:** [00-rich-blocks](00-rich-blocks.md) · **Related:** [02-links](02-links.md), [03-diagrams](03-diagrams.md)

## 1. Goal

Allow users to write **Markdown** inside a board using the same **GitHub** syntax they are already familiar with: tables, checklists, syntax-highlighted code, alerts, math equations, inline Mermaid diagrams, and links to other items in the platform.

**Use cases:** notes next to a diagram, concise feature specs, meeting checklists, formatted sticky notes, and architecture diagram documentation.

## 2. Options: How Users Choose

### 2.1 Element Level
Every text block on a board has a **Text format**:

| Option | Result |
|---|---|
| **Plain** (default) | Standard Excalidraw text element, unchanged |
| **Markdown** | Rich Block using the `markdown` engine |

**Converting between the two** via the properties panel or context menu:
- **Plain → Markdown:** The text becomes the source, keeping the same position and width.
- **Markdown → Plain:** The text becomes the raw Markdown source as-is, so nothing is lost and it can be converted back to Markdown in one click ([ADR 0026](../decisions/0026-markdown-blocks.md), per user request rather than stripping formatting).
- **Markdown → Shapes ("Explode"):** Each heading becomes a larger text element, each list becomes bulleted text, tables become rectangles, all wrapped in a frame. This conversion is **one-way** (outside of undo).

### 2.2 Creation Methods
| Method | Details |
|---|---|
| Toolbar | "Markdown" tool next to the Text tool, suggested shortcut `Shift+M` (verify it isn't taken in Excalidraw) |
| Slash command | `/markdown` or `/md` in the command palette |
| Paste | If pasted text looks like Markdown (headings, lists, tables, fences), show a toast: **"Paste as Markdown"** or **"Paste as plain text"** |
| Paste from HTML | Copying from GitHub, Notion, or Google Docs: convert HTML to Markdown via `turndown` + `turndown-plugin-gfm` |
| Drag & drop | `.md`, `.markdown`, and `.txt` files |
| Auto-detect | If typing a line starting with `# `, `- [ ] `, or ```` ``` ```` in a plain text element, show a "Convert to Markdown?" prompt (can be disabled in settings) |

### 2.3 User Settings
| Setting | Values | Default |
|---|---|---|
| Default text format | Plain / Markdown | Plain |
| Markdown auto-detect | On / Off | On |
| Editor mode | Source / Split / Preview | Split |
| Default look | Hand-drawn / Clean | Hand-drawn |
| Default card style | None / Card / Sticky | None |
| Vim keybindings in editor | On / Off | Off |

### 2.4 Organization Policies (Admin)
| Policy | Default | Notes |
|---|---|---|
| Allow Markdown | On | |
| Allowed Raw HTML | GitHub-safe subset | Can be disabled completely |
| External images in Markdown | **Off** | When enabled, routed through our image proxy (like GitHub's camo) |
| Warn before opening external links | Off | |
| Allowed link domains | All | Optional allowlist |
| Max source size | 100 KB | |

### 2.5 Block Properties (Properties Panel)
- **Look:** Hand-drawn (Excalifont) or Clean (Nunito / Inter).
- **Card:** None, Card (border + padding), or Sticky (colored background + shadow).
- **Background:** From Excalidraw's color palette.
- **Font size:** S / M / L / XL (controls base size; headings scale proportionally).
- **Theme:** Auto / Light / Dark.
- **Direction:** Auto / LTR / RTL (§5).
- **Resize behavior:** Reflow / Scale.

## 3. Supported Syntax

### 3.1 CommonMark (Core)
Headings (`#` through `######`), paragraphs, **bold**, *italic*, `inline code`, blockquotes, lists (ordered, unordered, nested), `---`, links, images, and code blocks.

### 3.2 GitHub Flavored Markdown
| Feature | Example | Phase | Notes |
|---|---|---|---|
| Tables | `\| a \| b \|` | M1 | With alignment `:---:` |
| Task lists | `- [ ] todo` | M1 | **Interactive**: clicking updates the source (§6) |
| Strikethrough | `~~old~~` | M1 | |
| Autolinks | `https://...` | M1 | Including emails |
| Fenced code + highlighting | ```` ```ts ```` | M1 | Shiki with GitHub light/dark themes |
| Footnotes | `text[^1]` | M2 | Clicking the number scrolls within the block (or shows a tooltip if the block is short) |
| Alerts | `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]` | M2 | Same colors and icons as GitHub |
| Math | `$E=mc^2$`, `$$...$$`, ```` ```math ```` | M2 | MathJax with SVG output |
| Emoji shortcodes | `:rocket:` | M2 | Autocomplete when typing `:` |
| Mermaid inside Markdown | ```` ```mermaid ```` | M2 | Rendered inline like GitHub, using the engine from [03-diagrams](03-diagrams.md) |
| Other diagrams inside Markdown | ```` ```dot ````, ```` ```plantuml ````, ```` ```d2 ```` | M3 | If the engine is enabled for the org |
| Heading anchors | Every heading gets an id (`#my-heading`) | M2 | Enables linking to a specific heading ([02-links](02-links.md)) |
| HTML subset | `<details>`, `<summary>`, `<kbd>`, `<sub>`, `<sup>`, `<br>`, `<mark>` | M3 | `<details>` toggles via hotspot; open state stored in options |
| Line breaks | Single newline = `<br>` (option) | M1 | GitHub enables this in comments but not files. Make it a per-block **option**, defaulting to On (better for notes) |

### 3.3 Platform Extensions (from [02-links](02-links.md))
| Syntax | Meaning |
|---|---|
| `[[Board name]]` | Link to another board |
| `[[Board#Frame]]` | Link to a frame or element in a board |
| `[[#Frame]]` | Link within the same board |
| `@name` | User mention |
| `#123`, `org/repo#123`, `ABC-123` | GitHub issue/PR, Jira, Linear (if integration is enabled) |
| `![[Board#Frame]]` | Embed a preview of a frame from another board (M3) |

> This syntax is **input sugar** only. The source is stored as a standard GFM link (`[Title](/s/id?el=..)`), so the Markdown remains valid if exported or copied outside the platform.

### 3.4 Intentionally Unsupported
`<script>`, `<iframe>`, `<style>`, `style=""`, forms, event handlers, and any protocol other than `http`, `https`, `mailto`, and internal links.

## 4. Editor

**CodeMirror 6** with:
- `@codemirror/lang-markdown` + GFM extensions, plus syntax highlighting for code fences inside the editor.
- **Compact toolbar:** Bold, Italic, Strike, Link, Code, Quote, List, Numbered, Task, Table, Math, Mermaid.
- **Shortcuts:**

| Shortcut | Action |
|---|---|
| `Ctrl/Cmd+B` | Bold |
| `Ctrl/Cmd+I` | Italic |
| `Ctrl/Cmd+K` | Link (opens picker for boards and URLs) |
| `Ctrl/Cmd+E` | Inline code |
| `Ctrl/Cmd+Shift+7` / `8` / `9` | Numbered / Bullet / Task list |
| `Ctrl/Cmd+Enter` or `Esc` | Commit and close |
| `Tab` / `Shift+Tab` | Indent / Outdent in lists |

- **Autocomplete:**
  - `[[` → boards, frames, and headings.
  - `@` → workspace members.
  - `:` → emoji.
  - `/` at the start of a line → snippets (table, alert, mermaid, math, details).
- **Smart paste:** Pasting a URL while text is selected turns the selection into `[selected](url)`.
- **Table helper:** Tab between cells, Enter in the last cell to add a row, automatic column alignment.

## 5. Arabic & RTL

Our team and users include Arabic speakers, so this is **not optional**:
- Every paragraph, heading, and list item gets `dir="auto"` (direction determined by its first strong character).
- Code blocks and inline code are always `dir="ltr"`.
- Tables inherit direction from the first header cell, or from the explicit direction in options.
- Task list checkboxes and bullets flip to the right side in RTL.
- **Fonts:** Excalifont does not include Arabic glyphs, so we need fallbacks:
  - Clean: `IBM Plex Sans Arabic` or `Noto Sans Arabic`.
  - Hand-drawn: evaluate an Arabic handwritten-style font (small design task).
- The CodeMirror editor must handle bidi properly (`EditorView.perLineTextDirection`).
- Acceptance test: a block mixing Arabic + English + code + table renders and exports identically.

## 6. Canvas Interactions (Hotspots)

| Element | Behavior |
|---|---|
| External link | Opens in a new tab (with interstitial if policy is enabled) |
| Internal link | Navigates to the board or element ([02-links](02-links.md) §4) |
| Checkbox | Toggles `[ ]` ↔ `[x]` in the source via `sourceRange`, then re-renders. **Editors only**; viewers see it disabled |
| `<details>` | Expands/collapses (updates `options.openDetails[]`) |
| Code block | "Copy" button appears on hover |
| Mention | Hover card (name, avatar, role) |
| Footnote | Tooltip with footnote text |

## 7. Render Pipeline (`markdown` engine)

```
source
  → remark-parse
  → remark-gfm                 (tables, tasks, strike, autolinks, footnotes)
  → remark-math
  → remark-emoji / gemoji
  → remark-platform-links      (ours: [[...]], @mentions, refs → links + metadata)
  → remark-rehype
  → rehype-github-alerts
  → rehype-slug                (heading ids)
  → @shikijs/rehype            (code highlighting)
  → rehype-mathjax/svg
  → rehype-diagram-fences      (ours: ```mermaid etc. → SVG via diagram engines)
  → rehype-sanitize            (GitHub schema + our extensions)
  → HTML → offscreen layout → SVG + hotspots   (00-rich-blocks §4)
```

- This pipeline lives in a **single package** (`packages/markdown`) that runs in both the browser and the worker.
- The same pipeline outputs HTML for the live preview in the editor (skipping the SVG step).

### Typography
- Design tokens for font sizes, line height, spacing, code colors, and alert colors, for both light and dark themes.
- "Hand-drawn" look: body in Excalifont, code in Comic Shanns, tables with rough borders (`roughjs`) instead of straight lines.
- "Clean" look: body in Nunito or Inter, code in standard monospace.

## 8. Import / Export

| Operation | Details |
|---|---|
| Copy source | From the context menu |
| Export block → `.md` | Source with internal links converted to absolute URLs |
| Export board/frame → `.md` | Each frame becomes a section (`##`), MD blocks as text, diagrams as fenced code, images as attachments in a zip |
| PNG / SVG | Works out of the box (the block is an image) |
| Import `.md` | Single block, or "Split by headings" into multiple blocks arranged in a grid |

## 9. Search & AI
- The server indexes `customData.source` in Postgres FTS (with Arabic support: `simple` config + `unaccent`, and evaluate `pg_trgm`).
- Search results jump directly to the block inside the board.
- **AI (later):** "Summarize this board into a Markdown block" and "Convert these sticky notes into a spec".

## 10. Security
- `rehype-sanitize` with the GitHub schema (the default in `hast-util-sanitize` is GitHub's schema), plus only the extensions we need.
- URL protocol allowlist, and `rel="noopener noreferrer"` on every external link.
- External images are disabled by default; when enabled, they are routed through our **image proxy**:
  - Prevents SSRF (blocks private IPs).
  - Enforces size and timeout limits.
  - Hides the user's IP from the external host.
- Render timeout (2 seconds) and limits on nesting depth and table cells to prevent DoS.
- Fuzz tests on the pipeline using known XSS payloads.

## 11. Phases

| Phase | Scope | Estimate |
|---|---|---|
| **M1** | Plain/Markdown toggle, CommonMark + tables + tasks + strike + autolinks, Shiki, editor overlay, render pipeline, paste detection | 3 weeks |
| **M2** | Interactive hotspots, Alerts, Footnotes, Math, Emoji, Mermaid fences, full RTL, `[[links]]`, and `@mentions` | 3 weeks |
| **M3** | `<details>` and other diagrams inside Markdown, `.md` Import/Export, Paste HTML, Explode to shapes, `![[...]]` transclusion | 2–3 weeks |

## 12. Acceptance Criteria
- [ ] [GFM spec](https://github.github.com/gfm/) examples for supported features: ≥ 98% pass rate.
- [ ] Markdown renders visually close to GitHub (screenshot diff across 20 samples).
- [ ] Checkbox toggle by a viewer is rejected; by an editor syncs to all participants.
- [ ] Mixed Arabic/English block renders accurately on canvas and in exports.
- [ ] Pasting from a GitHub README preserves tables, code blocks, and lists.
- [ ] OWASP XSS cheat sheet payloads neither execute nor get stored.

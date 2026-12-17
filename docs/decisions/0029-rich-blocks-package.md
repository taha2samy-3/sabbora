# 0029: Markdown and diagram code in `packages/rich-blocks`

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
Markdown, diagram, and math code previously lived inside `apps/web`, under the board page folder (`app/s/[sceneId]/markdown`) and `lib`. Notes imported it via relative paths like `../markdown/math.ts`. [Spec 00](../specs/00-rich-blocks.md) specifies that rich blocks should be a standalone package (P1.7) so other parts of the app (notes, and later the worker) can use it without depending on a specific page.

## Decision
- **New package `@sabbora/rich-blocks`,** authored as TS source like the other packages ([ADR 0016](0016-ts-source-packages.md)). Next.js transpiles it (`transpilePackages`).
- **What moved:**
  - Pipeline (`markdown.ts`): Markdown to HTML.
  - SVG renderer (`render.ts`).
  - Mermaid (`mermaid.ts`) and diagram dispatch (`diagram.ts`).
  - Server-side Kroki client (`diagrams.ts`).
  - Math (`math.ts`) and Shiki highlighting (`highlight.ts`).
  - "Paste as Markdown" (`paste.ts`) and the CodeMirror editor (`md-editor.tsx`).
  - Arabic fonts (`fonts.ts`).
  - Their unit tests.
- **Subpath exports per module** (`@sabbora/rich-blocks/markdown`, `/render`, `/math`, `/diagrams-server`, etc.) rather than a single barrel `index`:
  - Server routes do not pull in browser-only code.
  - Heavy libraries (Mermaid, MathJax, Shiki) remain lazy-loaded only when needed.
- **Dependencies for this code moved to the package:** CodeMirror, MathJax, Mermaid, remark/rehype, Shiki, and turndown. `@excalidraw/mermaid-to-excalidraw` and `@fontsource` fonts stayed in `apps/web`: the former is used by the board screen, and the latter is where static assets are copied from.
- **The package is decoupled from app routes:** server-side PlantUML rendering uses a URL configured by the app (`setDiagramEndpoint`). The board page sets it to `/api/scenes/{id}/diagrams`.
- **What stayed in `apps/web`:** Excalidraw integration (`markdown-blocks.tsx`)—the format bar, overlay, canvas hotspots, paste, and drop handling. All of this is coupled to Excalidraw's API and our UI.

## Consequences
- Notes and the board share the same code from a single location.
- `pnpm test` inside the package runs its unit tests independently.
- The Dockerfile now copies `packages/rich-blocks/package.json` before install.

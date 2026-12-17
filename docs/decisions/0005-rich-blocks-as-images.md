# 0005: Markdown and Diagrams as Image Elements + customData

- **Status:** Accepted (technical rendering details to be finalized in spike P1.6)
- **Date:** 2026-12-16
- **Spec:** [00-rich-blocks](../specs/00-rich-blocks.md)

## Context
Excalidraw's text element renders via `fillText`, so it cannot support Markdown, tables, or diagrams.

## Decision
Any "source" content (Markdown, Mermaid, etc.) is rendered to SVG and placed as an `image` element, with the source stored in `element.customData`. The SVG must **not use `<foreignObject>`**.

## Alternatives
- Fork the renderer: violates [0002](0002-build-on-excalidraw.md).
- `embeddable` (DOM): does not appear in exports, and z-order breaks.

## Consequences
Export, collaboration, and zoom work out of the box. Interactivity (links and checkboxes) requires a hotspots map, and fonts must be embedded inside the SVG.

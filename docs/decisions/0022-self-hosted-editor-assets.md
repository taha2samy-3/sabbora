# 0022: Excalidraw assets (fonts) served by the app, with no CDN

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
Excalidraw 0.18 loads fonts from a CDN (esm.sh or unpkg) by default. This breaks air-gapped installs and leaks information to the CDN.

## Decision
- `apps/web/scripts/copy-excalidraw-assets.mjs` copies `dist/prod/fonts` (~13MB) to `public/excalidraw/` before `dev` and `build`, and the Docker image bundles them.
- The editor sets `window.EXCALIDRAW_ASSET_PATH = "/excalidraw/"`.
- **An E2E test verifies that zero requests leave the origin** while using the editor.

## Consequences
Any Excalidraw upgrade automatically re-runs the copy (the `.version` file changes).

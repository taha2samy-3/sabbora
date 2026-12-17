# 0002: Build on `@excalidraw/excalidraw` Without Forking

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
The drawing editor represents years of engineering work. Our product's value lies in its enterprise features, not in the canvas itself.

## Decision
Use `@excalidraw/excalidraw` (MIT) as a dependency pinned to an **exact version** (0.18.x), and wrap all interaction with it inside `packages/editor` and `packages/rich-blocks`. **No forking.**

## Alternatives
- **Write a canvas from scratch:** 6–12 extra months of work.
- **tldraw SDK:** commercial license + license key.
- **Fork Excalidraw:** ongoing merge maintenance burden.

## Consequences
We are constrained to the public API (`customData`, `onChange`, `renderEmbeddable`, etc.). Any version upgrade must pass end-to-end tests.

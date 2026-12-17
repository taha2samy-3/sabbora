# 0037: Dark mode

- **Status:** Accepted
- **Date:** 2026-12-17
- **Phase:** P1 (UI), implemented in PR #3

## Context
Excalidraw supports dark mode for the canvas, but the surrounding pages and board toolbar stayed light. In dark mode, a board had a dark canvas under a white bar, and the dashboard had no dark mode at all.

## Decision
- **Single per-browser preference:** Light, Dark, or System, selectable from the avatar menu.
  - Stored in `localStorage` (`sab-theme`), synced across open tabs, and tracks the OS preference when set to System.
  - Not stored on the board: theme is a personal preference, and `pickAppState` already excludes `theme` ([ADR 0031](0031-realtime.md)).
- **No white flash:** a small inline script in `<head>` (`THEME_SCRIPT` in `lib/theme-script.ts`) adds `class="dark"` to `<html>` before the page paints.
- **Colors invert via tokens, not `dark:` classes:**
  - Inside `.dark`, we invert `--color-stone-*` (light ↔ dark) and `--color-surface`.
  - Tint scales (`red`, `amber`, `emerald`, `sky`, …): 50/100/200 become deeper tones, while 600–900 text shades become lighter.
  - Every page and board UI element (Notes, editor, minimap) adapts to dark mode without touching individual elements.
  - Convention: white surfaces use `bg-surface`; `text-white` is reserved for fixed accent colors (`brand`); backgrounds that must stay dark in both themes (like dialog backdrops) use `black/…` rather than `stone-900`.
- **Excalidraw stays in sync:** the board passes `theme` to Excalidraw, and switching light/dark from Excalidraw's own menu updates the app-wide setting via `onChange`, so the toolbar and canvas never diverge.
- **Thumbnails:** saved in light theme. In dark mode we apply Excalidraw's own CSS filter (`invert(93%) hue-rotate(180deg)`) instead of generating a second thumbnail.

## Alternatives
- **`dark:` on every element:** hundreds of classes to write and review on every change, and any missed element stays bright white.
- **Cookie with server-rendered class:** would force every page to read cookies, and the server cannot detect the OS `System` preference. The `<head>` script is simpler and achieves the same result.

## Consequences
- Every new color must be chosen to work in both themes: either an inverting token or an intentionally fixed color.
- Notes Markdown CSS (hex colors) has its own `.dark` overrides in `globals.css`.
- Keycloak login pages do not follow this setting because they belong to the IdP.

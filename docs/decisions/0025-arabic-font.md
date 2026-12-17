# 0025: Self-hosted Arabic font bound to Excalidraw fonts

- **Status:** Accepted
- **Date:** 2026-12-16

## Context
Excalidraw's built-in fonts (Excalifont, Virgil, Nunito, etc.) do not include Arabic glyphs, so the browser falls back to whatever Arabic font is installed on the device. This causes two problems:
- Appearance differs from one device to another.
- Excalidraw measures text width with one font while the browser may render it with another, causing Arabic text to clip at the edges (reported by users).

## Decision
- We use **IBM Plex Sans Arabic** (OFL, from `@fontsource`), copied into `public/excalidraw/fonts/PlexArabic` alongside Excalidraw's fonts ([ADR 0022](0022-self-hosted-editor-assets.md)).
- We register it via the FontFace API **under the same font family names as Excalidraw's fonts**, scoped to the Arabic `unicode-range` only. That way only Arabic glyphs come from it, while Latin text stays in Excalidraw's font.
- It loads when the editor opens—a single 43KB file. Once loaded, Excalidraw automatically re-measures and re-renders text (it listens to the `loadingdone` event).
- Markdown blocks use the same font: Arabic 400 and 700, plus its Latin glyphs for the Clean look.

## Consequences
- Arabic renders consistently across all devices, works offline, and is measured accurately.
- Text written previously with a different font may retain an inaccurate measured width until edited.
- Exporting a board to SVG from Excalidraw does not embed this font, so exported SVGs rely on the viewer's system fonts. This needs a solution later.
- ~~No handwritten-style Arabic font yet~~ (resolved in the addendum below).

## Addendum: Handwritten-style Arabic font (P1.14)
- **Marhey** (OFL, from `@fontsource/marhey`, Arabic glyphs only at 16KB per weight), copied into `public/excalidraw/fonts/Marhey`.
- Registered under Excalidraw's handwritten font family names (Excalifont, Virgil, and Comic Shanns). Other fonts remain on Plex.
- In Markdown blocks: the Hand look uses Marhey under the name `SabMdArabicHand`, while Clean and code remain on Plex. Marhey gets its own family name to avoid having two fonts with the same name and weight.
- Previously written handwritten Arabic text will change appearance, and Excalidraw re-measures it automatically once the font loads.

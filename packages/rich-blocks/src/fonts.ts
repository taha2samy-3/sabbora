// Arabic glyphs for Excalidraw's fonts (ADR 0025).
// Excalidraw's fonts have no Arabic, so the browser borrows glyphs from whatever font the device has:
// text then looks different per machine, and Excalidraw's measured width can disagree with what is
// drawn, which clips the text. We register IBM Plex Sans Arabic (self-hosted) under each Excalidraw
// family name, limited to the Arabic range: Arabic letters always come from it, everything else is
// unchanged. Excalidraw re-measures and redraws text when fonts finish loading ("loadingdone").

const ARABIC_RANGE =
  "U+0600-06FF,U+0750-077F,U+0870-088E,U+0890-0891,U+0897-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC";

// the families Excalidraw 0.18 draws text with: hand-drawn ones get a handwritten Arabic (Marhey),
// the others IBM Plex Sans Arabic
const HAND_FAMILIES = ["Excalifont", "Virgil", "Comic Shanns"];
const FAMILIES = [
  ...HAND_FAMILIES,
  "Nunito",
  "Lilita One",
  "Liberation Sans",
  "Cascadia",
  "Assistant",
];

export const ARABIC_FONT_URL = (weight: 400 | 700) =>
  `/excalidraw/fonts/PlexArabic/PlexArabic-${weight}.woff2`;
export const ARABIC_HAND_FONT_URL = (weight: 400 | 700) =>
  `/excalidraw/fonts/Marhey/Marhey-${weight}.woff2`;

let registered = false;

export function registerArabicFonts() {
  if (registered || typeof document === "undefined" || !("fonts" in document)) return;
  registered = true;
  for (const family of FAMILIES) {
    const url = HAND_FAMILIES.includes(family) ? ARABIC_HAND_FONT_URL(400) : ARABIC_FONT_URL(400);
    const face = new FontFace(family, `url(${url}) format("woff2")`, {
      unicodeRange: ARABIC_RANGE,
      weight: "400",
      display: "swap",
    });
    document.fonts.add(face);
    // load now (two small files shared by all faces: Plex 43 KB, Marhey 16 KB), so text typed later is measured with it
    face.load().catch((err) => console.warn("[fonts] Arabic font failed to load", err));
  }
}

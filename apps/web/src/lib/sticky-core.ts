// Sticky notes and board notes are one kind of note seen two ways (plan 0001): a sticky's color is
// a note level. The fills are Excalidraw's own light background swatches, so picking a background
// in Excalidraw's palette changes the level too. Pure helpers, shared by the editor and tests.
import type { NoteColor } from "./note-style.ts";

export const STICKY_FILLS: Record<NoteColor, string> = {
  red: "#ffc9c9",
  orange: "#ffd8a8",
  yellow: "#ffe066",
  green: "#b2f2bb",
  teal: "#96f2d7",
  blue: "#a5d8ff",
  violet: "#d0bfff",
  gray: "#e9ecef",
};
/** a new sticky is light yellow, like paper ones, and has no level ("Warning" is a darker yellow) */
export const DEFAULT_STICKY_FILL = "#ffec99";
export const MAX_STICKY_TEXT = 280;

export const fillOf = (color: NoteColor | null | undefined) =>
  color ? STICKY_FILLS[color] : DEFAULT_STICKY_FILL;

/** the level a sticky's background stands for (null: a color outside the palette) */
export function levelOfFill(fill: string | null | undefined): NoteColor | null {
  const f = (fill ?? "").toLowerCase();
  for (const [k, v] of Object.entries(STICKY_FILLS)) if (v === f) return k as NoteColor;
  return null;
}

/** what a note says, as plain text for a sticky: Markdown marks dropped, cut to fit */
export function markdownToPlain(md: string, max = MAX_STICKY_TEXT): string {
  const text = md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*[-*+]\s+\[( |x|X)\]\s+/gm, (_m, x: string) => (x.trim() ? "☑ " : "☐ "))
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * Wraps text to fit a box, shrinking the font until it does (or the smallest size is reached).
 * `measure(line, size)` gives a line's width in px. Words longer than a line are cut.
 */
export function fitText(
  text: string,
  measure: (line: string, size: number) => number,
  box: { width: number; height: number },
  sizes: readonly number[] = [20, 18, 16, 14, 12],
  lineHeight = 1.25,
): { text: string; size: number } {
  let best = { text, size: sizes.at(-1) ?? 12 };
  for (const size of sizes) {
    const lines: string[] = [];
    for (const para of text.split("\n")) {
      let line = "";
      for (const word of para.split(/(\s+)/)) {
        if (!word) continue;
        const next = line + word;
        if (measure(next.trimEnd(), size) <= box.width || !line.trim()) {
          // a single word wider than the box: cut it into pieces that fit
          if (!line.trim() && measure(word, size) > box.width) {
            let piece = "";
            for (const ch of word) {
              if (measure(piece + ch, size) > box.width && piece) {
                lines.push(piece);
                piece = "";
              }
              piece += ch;
            }
            line = piece;
          } else line = next;
        } else {
          lines.push(line.trimEnd());
          line = word.trimStart();
        }
      }
      lines.push(line.trimEnd());
    }
    best = { text: lines.join("\n"), size };
    if (lines.length * size * lineHeight <= box.height) return best;
  }
  return best;
}

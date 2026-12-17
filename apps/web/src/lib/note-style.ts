// Notes v2 (P1.16, ADR 0027): the color palette, labels and the board's color legend.
// Shared by the API (validation) and the notes panel (display), so no server imports here.
import { z } from "zod";

/** a fixed palette (stored by key, so a theme can restyle it); no color = the default note */
export const NOTE_COLORS = {
  red: "#e03131",
  orange: "#f76707",
  yellow: "#f59f00",
  green: "#2f9e44",
  teal: "#0c8599",
  blue: "#1971c2",
  violet: "#6741d9",
  gray: "#868e96",
} as const;
export type NoteColor = keyof typeof NOTE_COLORS;
export const NOTE_COLOR_KEYS = Object.keys(NOTE_COLORS) as NoteColor[];
export const DEFAULT_NOTE_COLOR = "#6965db";
export const noteColorHex = (c: NoteColor | null | undefined) =>
  c ? NOTE_COLORS[c] : DEFAULT_NOTE_COLOR;

export const MAX_LABELS_PER_NOTE = 10;
export const MAX_LABEL_LENGTH = 32;
export const MAX_LEGEND_LENGTH = 40;

/** trim, collapse spaces, drop empties and case-insensitive duplicates, keep the first spelling */
export function normalizeLabels(labels: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of labels) {
    const l = raw.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LENGTH);
    const key = l.toLocaleLowerCase();
    if (!l || seen.has(key)) continue;
    seen.add(key);
    out.push(l);
  }
  return out;
}

/** "a, b ,c" (or one per line) → labels */
export const parseLabels = (text: string) => normalizeLabels(text.split(/[,\n]/));

export const noteColorSchema = z.enum(NOTE_COLOR_KEYS as [NoteColor, ...NoteColor[]]);
export const noteDirSchema = z.enum(["auto", "ltr", "rtl"]);
export const labelsSchema = z
  .array(z.string().max(200))
  .max(50)
  .transform(normalizeLabels)
  .pipe(z.array(z.string()).max(MAX_LABELS_PER_NOTE));

/** what each color means on this board, e.g. { red: "Blocker", green: "Done" } */
export type NoteLegend = Partial<Record<NoteColor, string>>;

/** levels every board starts with (close to GitHub's alert kinds); a board can rename any */
export const DEFAULT_LEGEND: Record<NoteColor, string> = {
  red: "Critical",
  orange: "High",
  yellow: "Warning",
  violet: "Important",
  blue: "Info",
  teal: "Tip",
  green: "Done",
  gray: "Low",
};
/** the board's own names over the defaults (a cleared name falls back to the default) */
export const effectiveLegend = (stored: NoteLegend): Record<NoteColor, string> => ({
  ...DEFAULT_LEGEND,
  ...stored,
});
export const legendSchema = z.partialRecord(noteColorSchema, z.string().max(200)).transform((m) => {
  const out: NoteLegend = {};
  for (const k of NOTE_COLOR_KEYS) {
    const v = m[k]?.replace(/\s+/g, " ").trim().slice(0, MAX_LEGEND_LENGTH);
    if (v) out[k] = v;
  }
  return out;
});

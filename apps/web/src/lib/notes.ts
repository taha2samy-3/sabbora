// Board notes (P1.13, ADR 0027): validation and the JSON shape the editor gets.
import { schema } from "@sabbora/db";
import { MAX_MARKDOWN_SOURCE } from "@sabbora/rich-blocks/markdown";
import { inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./db.ts";
import {
  labelsSchema,
  NOTE_COLOR_KEYS,
  type NoteColor,
  noteColorSchema,
  noteDirSchema,
} from "./note-style.ts";

export const MAX_NOTES_PER_SCENE = 500;
export const MAX_LINKS_PER_NOTE = 200;

/** Excalidraw element ids are short random strings; refuse anything else */
const elementId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const elementIds = z
  .array(elementId)
  .max(MAX_LINKS_PER_NOTE)
  .transform((ids) => [...new Set(ids)]);

const fields = {
  body: z.string().max(MAX_MARKDOWN_SOURCE),
  elementIds,
  dir: noteDirSchema,
  color: noteColorSchema.nullable(),
  labels: labelsSchema,
};
export const createNoteSchema = z.object({
  body: fields.body,
  elementIds: elementIds.default([]),
  dir: noteDirSchema.default("auto"),
  color: fields.color.default(null),
  labels: labelsSchema.default([]),
});
export const updateNoteSchema = z
  .object(fields)
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), "nothing to update");

export type NoteDto = {
  id: string;
  body: string;
  elementIds: string[];
  dir: "auto" | "ltr" | "rtl";
  color: NoteColor | null;
  labels: string[];
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** written by the person asking: commenters may edit and delete their own notes */
  mine: boolean;
};

export const noteDto = (
  n: typeof schema.sceneNotes.$inferSelect,
  names: Map<string, string>,
  viewerId: string,
): NoteDto => ({
  id: n.id,
  body: n.body,
  elementIds: n.elementIds,
  dir: n.dir,
  // a color the palette no longer has shows as the default
  color: NOTE_COLOR_KEYS.includes(n.color as NoteColor) ? (n.color as NoteColor) : null,
  labels: n.labels,
  createdBy: n.createdBy ? (names.get(n.createdBy) ?? null) : null,
  updatedBy: n.updatedBy ? (names.get(n.updatedBy) ?? null) : null,
  createdAt: n.createdAt.toISOString(),
  updatedAt: n.updatedAt.toISOString(),
  mine: n.createdBy === viewerId,
});

/** id → display name, for "created by" lines */
export async function userNames(ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return new Map<string, string>();
  const rows = await getDb()
    .select({ id: schema.users.id, name: schema.users.name })
    .from(schema.users)
    .where(inArray(schema.users.id, wanted));
  return new Map(rows.map((r) => [r.id, r.name]));
}

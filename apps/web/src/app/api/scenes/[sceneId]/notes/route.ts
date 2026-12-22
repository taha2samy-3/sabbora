// Board notes: list (viewers) and create (editors). P1.13, ADR 0027.
import { schema } from "@sabbora/db";
import { canComment, newId } from "@sabbora/shared";
import { asc, count, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../lib/http.ts";
import { boardEvent } from "../../../../../lib/live-events.ts";
import { effectiveLegend, legendSchema } from "../../../../../lib/note-style.ts";
import {
  createNoteSchema,
  MAX_NOTES_PER_SCENE,
  noteDto,
  userNames,
} from "../../../../../lib/notes.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    if (!(await sceneForUser(db, user, sceneId))) throw new HttpError(404, "not found");
    const [scene] = await db
      .select({ legend: schema.scenes.noteLegend })
      .from(schema.scenes)
      .where(eq(schema.scenes.id, sceneId));
    const notes = await db
      .select()
      .from(schema.sceneNotes)
      .where(eq(schema.sceneNotes.sceneId, sceneId))
      .orderBy(asc(schema.sceneNotes.createdAt));
    const names = await userNames(notes.flatMap((n) => [n.createdBy, n.updatedBy]));
    return Response.json({
      notes: notes.map((n) => noteDto(n, names, user.id)),
      legend: effectiveLegend(legendSchema.safeParse(scene?.legend ?? {}).data ?? {}),
    });
  });
}

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    // notes are how commenters comment (spec 04 §5.2)
    if (!canComment(access.role)) throw new HttpError(403, "read-only");
    const parsed = createNoteSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 200_000))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid note");
    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(schema.sceneNotes)
      .where(eq(schema.sceneNotes.sceneId, sceneId));
    if (n >= MAX_NOTES_PER_SCENE) throw new HttpError(409, "too many notes on this board");
    const [note] = await db
      .insert(schema.sceneNotes)
      .values({
        id: newId("note"),
        sceneId,
        body: parsed.data.body,
        elementIds: parsed.data.elementIds,
        dir: parsed.data.dir,
        color: parsed.data.color,
        labels: parsed.data.labels,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning();
    if (!note) throw new HttpError(500, "insert failed");
    void boardEvent(sceneId, "notes");
    return Response.json(
      { note: noteDto(note, new Map([[user.id, user.name]]), user.id) },
      { status: 201 },
    );
  });
}

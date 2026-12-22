// One board note: edit / delete (editors). P1.13, ADR 0027.
import { schema } from "@sabbora/db";
import { canComment, canEdit } from "@sabbora/shared";
import { and, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../lib/access.ts";
import { getDb } from "../../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../../lib/http.ts";
import { boardEvent } from "../../../../../../lib/live-events.ts";
import { noteDto, updateNoteSchema, userNames } from "../../../../../../lib/notes.ts";

type Ctx = { params: Promise<{ sceneId: string; noteId: string }> };

async function editorAccess(req: NextRequest, params: Ctx["params"]) {
  assertSameOrigin(req);
  const user = await requireApiUser();
  const { sceneId, noteId } = await params;
  const db = getDb();
  const access = await sceneForUser(db, user, sceneId);
  if (!access) throw new HttpError(404, "not found");
  if (!canComment(access.role)) throw new HttpError(403, "read-only");
  const note = and(eq(schema.sceneNotes.id, noteId), eq(schema.sceneNotes.sceneId, sceneId));
  return {
    user,
    db,
    // editors change any note, commenters only their own
    where: canEdit(access.role) ? note : and(note, eq(schema.sceneNotes.createdBy, user.id)),
  };
}

export function PATCH(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const { user, db, where } = await editorAccess(req, params);
    const parsed = updateNoteSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 200_000))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid note");
    const [note] = await db
      .update(schema.sceneNotes)
      .set({ ...parsed.data, updatedBy: user.id, updatedAt: new Date() })
      .where(where)
      .returning();
    if (!note) throw new HttpError(404, "not found");
    void boardEvent(note.sceneId, "notes");
    return Response.json({
      note: noteDto(note, await userNames([note.createdBy, note.updatedBy]), user.id),
    });
  });
}

export function DELETE(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const { db, where } = await editorAccess(req, params);
    const gone = await db
      .delete(schema.sceneNotes)
      .where(where)
      .returning({ id: schema.sceneNotes.id });
    if (!gone.length) throw new HttpError(404, "not found");
    void boardEvent((await params).sceneId, "notes");
    return new Response(null, { status: 204 });
  });
}

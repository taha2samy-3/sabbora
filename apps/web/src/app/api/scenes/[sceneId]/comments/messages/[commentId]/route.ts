// One comment: edit your own (PATCH), delete your own, or anyone's as an editor (DELETE).
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../../lib/access.ts";
import {
  deleteComment,
  editComment,
  editCommentSchema,
} from "../../../../../../../lib/comments.ts";
import { getDb } from "../../../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../../../lib/http.ts";

type Ctx = { params: Promise<{ sceneId: string; commentId: string }> };

async function actorFor(req: NextRequest, params: Ctx["params"]) {
  assertSameOrigin(req);
  const user = await requireApiUser();
  const { sceneId, commentId } = await params;
  const db = getDb();
  const access = await sceneForUser(db, user, sceneId);
  if (!access) throw new HttpError(404, "not found");
  return { db, actor: { id: user.id, role: access.role }, sceneId, commentId };
}

export function PATCH(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const { db, actor, sceneId, commentId } = await actorFor(req, params);
    const parsed = editCommentSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 64_000))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid comment");
    await editComment(db, actor, sceneId, commentId, parsed.data);
    return new Response(null, { status: 204 });
  });
}

export function DELETE(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const { db, actor, sceneId, commentId } = await actorFor(req, params);
    await deleteComment(db, actor, sceneId, commentId);
    return new Response(null, { status: 204 });
  });
}

// One comment thread: reply (POST), resolve / reopen / move its pin (PATCH), delete it (DELETE).
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../lib/access.ts";
import {
  deleteThread,
  reply,
  replySchema,
  threadPatchSchema,
  updateThread,
} from "../../../../../../lib/comments.ts";
import { getDb } from "../../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../../lib/http.ts";

type Ctx = { params: Promise<{ sceneId: string; threadId: string }> };

async function actorFor(req: NextRequest, params: Ctx["params"], withBody = true) {
  assertSameOrigin(req);
  const user = await requireApiUser();
  const { sceneId, threadId } = await params;
  const db = getDb();
  const access = await sceneForUser(db, user, sceneId);
  if (!access) throw new HttpError(404, "not found");
  const json = withBody ? JSON.parse(new TextDecoder().decode(await readBody(req, 64_000))) : null;
  return { db, actor: { id: user.id, role: access.role }, sceneId, threadId, json };
}

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const { db, actor, sceneId, threadId, json } = await actorFor(req, params);
    const parsed = replySchema.safeParse(json);
    if (!parsed.success) throw new HttpError(400, "invalid comment");
    const id = await reply(db, actor, sceneId, threadId, parsed.data);
    return Response.json({ id }, { status: 201 });
  });
}

export function PATCH(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const { db, actor, sceneId, threadId, json } = await actorFor(req, params);
    const parsed = threadPatchSchema.safeParse(json);
    if (!parsed.success) throw new HttpError(400, "invalid change");
    await updateThread(db, actor, sceneId, threadId, parsed.data);
    return new Response(null, { status: 204 });
  });
}

export function DELETE(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const { db, actor, sceneId, threadId } = await actorFor(req, params, false);
    await deleteThread(db, actor, sceneId, threadId);
    return new Response(null, { status: 204 });
  });
}

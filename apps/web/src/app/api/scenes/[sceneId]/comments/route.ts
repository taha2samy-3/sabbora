// Board comments (P3.4, plan 0001): list threads (anyone who sees the board), start one (commenters).
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../lib/access.ts";
import { createThread, createThreadSchema, listThreads } from "../../../../../lib/comments.ts";
import { getDb } from "../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../lib/http.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    if (!(await sceneForUser(db, user, sceneId))) throw new HttpError(404, "not found");
    return Response.json(
      { threads: await listThreads(db, sceneId, user.id) },
      { headers: { "cache-control": "no-store" } },
    );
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
    const parsed = createThreadSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 64_000))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid comment");
    const id = await createThread(db, { id: user.id, role: access.role }, sceneId, parsed.data);
    return Response.json({ id }, { status: 201 });
  });
}

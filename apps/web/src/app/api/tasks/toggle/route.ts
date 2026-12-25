// POST /api/tasks/toggle — check/uncheck a Markdown task checkbox directly inside a Doc.
import { schema } from "@sabbora/db";
import { toggleTask } from "@sabbora/rich-blocks/markdown";
import { canEdit } from "@sabbora/shared";
import { eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { sceneForUser } from "../../../../lib/access.ts";
import { getDb } from "../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../lib/http.ts";
import { reindexScene } from "../../../../lib/search-index.ts";

const bodySchema = z.object({
  docId: z.string().min(1).max(64),
  index: z.number().int().min(0).max(5000),
});

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = bodySchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 1024))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid task payload");

    const db = getDb();
    const access = await sceneForUser(db, user, parsed.data.docId);
    if (access?.scene.kind !== "doc") throw new HttpError(404, "doc not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only access");

    const nextMd = toggleTask(access.scene.docMd ?? "", parsed.data.index);
    if (nextMd === null) throw new HttpError(404, "task not found");

    await db
      .update(schema.scenes)
      .set({
        docMd: nextMd,
        version: sql`${schema.scenes.version} + 1`,
        updatedAt: new Date(),
        updatedBy: user.id,
      })
      .where(eq(schema.scenes.id, parsed.data.docId));
    void reindexScene(db, parsed.data.docId).catch(() => undefined);
    return Response.json({ ok: true });
  });
}

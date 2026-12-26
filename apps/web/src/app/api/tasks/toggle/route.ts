// POST /api/tasks/toggle — check/uncheck a Markdown task safely (expectedText + version lock).
import { schema } from "@sabbora/db";
import { toggleTaskSafe } from "@sabbora/rich-blocks/markdown";
import { canEdit } from "@sabbora/shared";
import { and, eq, sql } from "drizzle-orm";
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
  expectedText: z.string().max(1000).optional(),
});

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = bodySchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid task payload");

    const db = getDb();
    const access = await sceneForUser(db, user, parsed.data.docId);
    if (access?.scene.kind !== "doc") throw new HttpError(404, "doc not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only access");

    const toggled = toggleTaskSafe(
      access.scene.docMd ?? "",
      parsed.data.index,
      parsed.data.expectedText,
    );
    if (!toggled.ok) {
      if (toggled.reason === "conflict") {
        throw new HttpError(409, "task changed in doc; refreshed list");
      }
      throw new HttpError(404, "task not found");
    }

    const updated = await db
      .update(schema.scenes)
      .set({
        docMd: toggled.next,
        version: sql`${schema.scenes.version} + 1`,
        updatedAt: new Date(),
        updatedBy: user.id,
      })
      .where(
        and(
          eq(schema.scenes.id, parsed.data.docId),
          eq(schema.scenes.version, access.scene.version),
        ),
      )
      .returning({ version: schema.scenes.version });

    if (updated.length === 0) {
      throw new HttpError(409, "doc was edited concurrently; please refresh");
    }

    void reindexScene(db, parsed.data.docId).catch(() => undefined);
    return Response.json({ ok: true, done: toggled.done, version: updated[0]?.version });
  });
}

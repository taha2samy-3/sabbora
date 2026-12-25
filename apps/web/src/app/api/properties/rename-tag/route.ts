// POST /api/properties/rename-tag — access-safe global tag rename/merge with consistent normalization.
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { listAccessibleScenes } from "../../../../lib/access.ts";
import { getDb } from "../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../lib/http.ts";
import { reindexScene } from "../../../../lib/search-index.ts";

const schemaBody = z.object({
  from: z.string().trim().min(1).max(60),
  to: z.string().trim().min(1).max(60),
});

const normTag = (raw: unknown) => String(raw).trim().replace(/^#/, "");

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = schemaBody.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 2048))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid tag rename payload");
    const from = normTag(parsed.data.from);
    const to = normTag(parsed.data.to);
    if (!from || !to || from === to) throw new HttpError(400, "tags must differ");

    const db = getDb();
    const accessible = await listAccessibleScenes(db, user, {
      maxAccessible: 1000,
      maxScanned: 5000,
    });

    const targets = accessible.filter((r) => {
      if (!canEdit(r.role)) return false;
      return Array.isArray(r.properties?.tags) && r.properties.tags.map(normTag).includes(from);
    });

    const updatedIds: string[] = [];
    await db.transaction(async (tx) => {
      for (const r of targets) {
        const curTags = Array.isArray(r.properties?.tags)
          ? r.properties.tags.map(normTag).filter(Boolean)
          : [];
        const nextTags = [...new Set(curTags.map((t) => (t === from ? to : t)))];
        const nextProps = { ...(r.properties ?? {}), tags: nextTags };
        await tx
          .update(schema.scenes)
          .set({
            properties: nextProps,
            version: sql`${schema.scenes.version} + 1`,
            updatedAt: new Date(),
            updatedBy: user.id,
          })
          .where(eq(schema.scenes.id, r.id));
        updatedIds.push(r.id);
      }
    });

    for (const id of updatedIds) void reindexScene(db, id).catch(() => undefined);
    return Response.json({ updated: updatedIds.length, from, to });
  });
}

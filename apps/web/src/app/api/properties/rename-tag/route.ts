// POST /api/properties/rename-tag — access-safe global tag rename/merge with consistent normalization.
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { listAccessibleScenes } from "../../../../lib/access.ts";
import { getDb } from "../../../../lib/db.ts";
import { renameInlineTag } from "../../../../lib/doc-core.ts";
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

    const inlineTag = new RegExp(`#${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i");
    const candidates = accessible
      .filter(
        (r) =>
          canEdit(r.role) &&
          ((Array.isArray(r.properties?.tags) && r.properties.tags.map(normTag).includes(from)) ||
            (r.kind === "doc" && inlineTag.test(r.docMd ?? ""))),
      )
      .map((r) => r.id);

    const updatedIds: string[] = [];
    if (candidates.length)
      await db.transaction(async (tx) => {
        // read again under row locks: a save made meanwhile is never overwritten (plan 0004 D5)
        const rows = await tx
          .select({
            id: schema.scenes.id,
            kind: schema.scenes.kind,
            properties: schema.scenes.properties,
            docMd: schema.scenes.docMd,
          })
          .from(schema.scenes)
          .where(and(inArray(schema.scenes.id, candidates), isNull(schema.scenes.deletedAt)))
          .for("update");
        for (const r of rows) {
          const curTags = Array.isArray(r.properties?.tags)
            ? r.properties.tags.map(normTag).filter(Boolean)
            : [];
          const tagsChanged = curTags.includes(from);
          const nextTags = [...new Set(curTags.map((t) => (t === from ? to : t)))];
          const nextMd = r.kind === "doc" && r.docMd ? renameInlineTag(r.docMd, from, to) : r.docMd;
          if (!tagsChanged && nextMd === r.docMd) continue;
          await tx
            .update(schema.scenes)
            .set({
              ...(tagsChanged ? { properties: { ...(r.properties ?? {}), tags: nextTags } } : {}),
              ...(nextMd !== r.docMd ? { docMd: nextMd } : {}),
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

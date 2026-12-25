// POST /api/docs/[sceneId]/extract — Note Composer: extract a heading section into a new Doc
// and replace the body with an ![[doc:<newId>]] transclusion embed.
import { schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import { eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../lib/http.ts";
import { extractHeadingSection } from "../../../../../lib/note-composer.ts";
import { reindexScene } from "../../../../../lib/search-index.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

const bodySchema = z.object({ heading: z.string().trim().min(1).max(200) });

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (access?.scene.kind !== "doc") throw new HttpError(404, "doc not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only access");

    const parsed = bodySchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid heading");

    const extracted = extractHeadingSection(access.scene.docMd ?? "", parsed.data.heading);
    if (!extracted) throw new HttpError(404, "heading not found in document");

    const newDocId = newId("scene");
    const updatedParentMd = extracted.remainingMd(newDocId);
    const parentProps = access.scene.properties ?? {};
    const inheritedTags = Array.isArray(parentProps.tags) ? parentProps.tags.map(String) : [];

    await db.transaction(async (tx) => {
      await tx.insert(schema.scenes).values({
        id: newDocId,
        spaceId: access.scene.spaceId,
        collectionId: access.scene.collectionId,
        kind: "doc",
        title: extracted.title,
        docMd: extracted.sectionMd,
        properties: { status: "draft", ...(inheritedTags.length ? { tags: inheritedTags } : {}) },
        createdBy: user.id,
        updatedBy: user.id,
      });
      await tx
        .update(schema.scenes)
        .set({
          docMd: updatedParentMd,
          version: sql`${schema.scenes.version} + 1`,
          updatedAt: new Date(),
          updatedBy: user.id,
        })
        .where(eq(schema.scenes.id, sceneId));
    });

    void reindexScene(db, newDocId).catch(() => undefined);
    void reindexScene(db, sceneId).catch(() => undefined);

    return Response.json(
      { newDocId, title: extracted.title, parentDocMd: updatedParentMd },
      { status: 201 },
    );
  });
}

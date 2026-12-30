// POST /api/docs/[sceneId]/extract — Note Composer: extract a heading section into a new Doc
// and replace the body with an ![[doc:<newId>]] transclusion embed.
import { schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import { and, eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { folderRoleFor, sceneForUser } from "../../../../../lib/access.ts";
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

const bodySchema = z.object({
  heading: z.string().trim().min(1).max(200),
  expectedVersion: z.number().int().positive().optional(),
});

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (access?.scene.kind !== "doc") throw new HttpError(404, "doc not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only access");
    // the new doc goes next to this one: editing this doc (maybe through a share on it alone)
    // is not enough, you must be able to add items to its folder
    const folderRole = await folderRoleFor(
      db,
      user,
      access.scene.spaceId,
      access.scene.collectionId ?? null,
    );
    if (!canEdit(folderRole))
      throw new HttpError(403, "you cannot add docs to this folder; ask for edit access to it");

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

    let parentVersion = access.scene.version + 1;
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
      const updated = await tx
        .update(schema.scenes)
        .set({
          docMd: updatedParentMd,
          version: sql`${schema.scenes.version} + 1`,
          updatedAt: new Date(),
          updatedBy: user.id,
        })
        .where(
          parsed.data.expectedVersion !== undefined
            ? and(
                eq(schema.scenes.id, sceneId),
                eq(schema.scenes.version, parsed.data.expectedVersion),
              )
            : eq(schema.scenes.id, sceneId),
        )
        .returning({ version: schema.scenes.version });
      if (updated.length === 0) {
        throw new HttpError(409, "doc changed concurrently; reload and retry");
      }
      parentVersion = updated[0]?.version ?? parentVersion;
    });

    void reindexScene(db, newDocId).catch(() => undefined);
    void reindexScene(db, sceneId).catch(() => undefined);

    return Response.json(
      { newDocId, title: extracted.title, parentDocMd: updatedParentMd, parentVersion },
      { status: 201 },
    );
  });
}

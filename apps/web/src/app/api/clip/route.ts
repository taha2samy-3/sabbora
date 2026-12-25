// Web Clipper endpoint (Phase 5): saves any article/URL as a Markdown Doc via scoped PAT.
import { schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { collectionInSpace, folderRoleFor } from "../../../lib/access.ts";
import { userFromBearer } from "../../../lib/api-tokens.ts";
import { audit } from "../../../lib/audit.ts";
import { getDb } from "../../../lib/db.ts";
import { HttpError, handle, readBody } from "../../../lib/http.ts";
import { reindexScene } from "../../../lib/search-index.ts";
import { listSpacesForActor } from "../../../lib/workspace-ops.ts";

const clipSchema = z.object({
  url: z
    .url()
    .refine((u) => u.startsWith("http://") || u.startsWith("https://"), "http/https URL required"),
  title: z.string().trim().min(1).max(200),
  markdown: z.string().max(400_000).default(""),
  tags: z.array(z.string().max(60)).max(20).default(["clipped"]),
  spaceId: z.string().max(64).optional(),
  collectionId: z.string().max(64).nullable().optional(),
});

export function POST(req: NextRequest) {
  return handle(async () => {
    const db = getDb();
    const actor = await userFromBearer(db, req.headers.get("authorization"));
    if (actor.scope !== "write") throw new HttpError(403, "write token required");

    const parsed = clipSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 500_000))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid clip payload");

    let spaceId = parsed.data.spaceId;
    const folderId = parsed.data.collectionId ?? null;
    if (!spaceId) {
      const spaces = await listSpacesForActor(db, actor);
      const writable = spaces.find((s) => canEdit(s.role));
      if (!writable) throw new HttpError(403, "no writable space available");
      spaceId = writable.id;
    }
    if (actor.allowedSpaceIds && !actor.allowedSpaceIds.includes(spaceId)) {
      throw new HttpError(403, "token does not allow this space");
    }
    if (folderId) {
      if (actor.allowedCollectionIds && !actor.allowedCollectionIds.includes(folderId)) {
        throw new HttpError(403, "token does not allow this folder");
      }
      if (!(await collectionInSpace(db, folderId, spaceId))) {
        throw new HttpError(404, "folder not found");
      }
    }
    const role = await folderRoleFor(db, actor.user, spaceId, folderId);
    if (!canEdit(role)) throw new HttpError(403, "cannot create doc here");

    const clippedAt = new Date().toISOString();
    const id = newId("scene");
    const body = `# ${parsed.data.title}\n\n> Source: ${parsed.data.url}\n\n${parsed.data.markdown.trim()}\n`;
    await db.insert(schema.scenes).values({
      id,
      spaceId,
      collectionId: folderId,
      kind: "doc",
      title: parsed.data.title,
      docMd: body,
      properties: {
        type: "clip",
        status: "draft",
        source_url: parsed.data.url,
        clipped_at: clippedAt,
        tags: parsed.data.tags,
      },
      createdBy: actor.user.id,
      updatedBy: actor.user.id,
    });
    void reindexScene(db, id).catch(() => undefined);
    await audit(db, {
      actorType: "user",
      actorId: actor.user.id,
      action: "doc.clipped",
      targetType: "scene",
      targetId: id,
      metadata: { sourceUrl: parsed.data.url },
    });
    return Response.json({ id, url: `/d/${id}`, title: parsed.data.title }, { status: 201 });
  });
}

// Fast POST /api/scenes for instant client-side board creation with immediate spinner feedback.
import { schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { collectionInSpace, folderRoleFor } from "../../../lib/access.ts";
import { audit } from "../../../lib/audit.ts";
import { getDb } from "../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../lib/http.ts";
import { clientIp } from "../../../lib/request-info.ts";

const createSchema = z.object({
  spaceId: z.string().min(1).max(64),
  collectionId: z.string().max(64).nullable().optional(),
  title: z.string().trim().min(1).max(200).optional(),
});

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = createSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid board payload");
    const db = getDb();
    const folderId = parsed.data.collectionId ?? null;
    if (folderId && !(await collectionInSpace(db, folderId, parsed.data.spaceId))) {
      throw new HttpError(404, "folder not found");
    }
    const role = await folderRoleFor(db, user, parsed.data.spaceId, folderId);
    if (!canEdit(role)) throw new HttpError(403, "read-only access");

    const id = newId("scene");
    const title = parsed.data.title ?? "Untitled board";
    await db.insert(schema.scenes).values({
      id,
      spaceId: parsed.data.spaceId,
      collectionId: folderId,
      title,
      createdBy: user.id,
      updatedBy: user.id,
    });
    // Non-blocking audit insert so creation responds immediately.
    void audit(db, {
      actorType: "user",
      actorId: user.id,
      action: "scene.created",
      targetType: "scene",
      targetId: id,
      ip: clientIp(req.headers),
    }).catch(() => undefined);

    return Response.json({ id, title }, { status: 201 });
  });
}

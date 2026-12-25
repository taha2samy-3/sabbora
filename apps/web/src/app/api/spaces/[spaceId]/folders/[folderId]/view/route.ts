// Persist folder Bases/Book view mode (grid | book | table | cards | kanban).
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { collectionInSpace, folderRoleFor } from "../../../../../../../lib/access.ts";
import { getDb } from "../../../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../../../lib/http.ts";

type Ctx = { params: Promise<{ spaceId: string; folderId: string }> };

const bodySchema = z.object({
  viewMode: z.enum(["grid", "book", "table", "cards", "kanban"]),
});

export function PATCH(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { spaceId, folderId } = await params;
    const db = getDb();
    const folder = await collectionInSpace(db, folderId, spaceId);
    if (!folder) throw new HttpError(404, "folder not found");
    const role = await folderRoleFor(db, user, spaceId, folderId);
    if (!role || !canEdit(role)) throw new HttpError(403, "read-only access");
    const parsed = bodySchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4_096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid viewMode");
    await db
      .update(schema.collections)
      .set({ viewMode: parsed.data.viewMode })
      .where(eq(schema.collections.id, folderId));
    return Response.json({ ok: true, viewMode: parsed.data.viewMode });
  });
}

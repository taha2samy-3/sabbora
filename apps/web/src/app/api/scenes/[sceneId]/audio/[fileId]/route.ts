// GET /api/scenes/[sceneId]/audio/[fileId] — permission-checked audio streaming from SeaweedFS.
import { schema } from "@sabbora/db";
import { and, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../lib/access.ts";
import { getDb } from "../../../../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../../../../lib/http.ts";
import { getObject } from "../../../../../../lib/storage.ts";

type Ctx = { params: Promise<{ sceneId: string; fileId: string }> };

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId, fileId } = await params;
    const db = getDb();
    if (!(await sceneForUser(db, user, sceneId))) throw new HttpError(404, "not found");

    const [file] = await db
      .select({ storageKey: schema.sceneFiles.storageKey, mimeType: schema.sceneFiles.mimeType })
      .from(schema.sceneFiles)
      .where(and(eq(schema.sceneFiles.sceneId, sceneId), eq(schema.sceneFiles.id, fileId)))
      .limit(1);
    if (!file?.mimeType.startsWith("audio/")) throw new HttpError(404, "audio not found");

    const obj = await getObject(file.storageKey);
    if (!obj) throw new HttpError(404, "audio missing");

    return new Response(obj.body, {
      headers: {
        "content-type": file.mimeType,
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
      },
    });
  });
}

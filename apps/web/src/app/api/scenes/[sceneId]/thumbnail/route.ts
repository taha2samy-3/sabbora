import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../lib/http.ts";
import { MAX_THUMBNAIL_BYTES } from "../../../../../lib/scene-data.ts";
import { getObject, keys, putObject } from "../../../../../lib/storage.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

/**
 * Thumbnails are rendered in the editor (ADR 0021) and uploaded as PNG. Boards changed without a
 * browser get a server-rendered SVG instead (ADR 0053) until the next upload replaces it.
 */
export function PUT(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const access = await sceneForUser(getDb(), user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only");
    const body = await readBody(req, MAX_THUMBNAIL_BYTES);
    if (!PNG_MAGIC.every((b, i) => body[i] === b))
      throw new HttpError(415, "thumbnail must be PNG");
    const key = keys.thumbnail(sceneId);
    await putObject(key, body, "image/png");
    await getDb()
      .update(schema.scenes)
      .set({ thumbnailKey: key })
      .where(eq(schema.scenes.id, sceneId));
    return Response.json({ ok: true });
  });
}

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const access = await sceneForUser(getDb(), user, sceneId);
    if (!access?.scene.thumbnailKey) throw new HttpError(404, "not found");
    const obj = await getObject(access.scene.thumbnailKey);
    if (!obj) throw new HttpError(404, "not found");
    const svg = access.scene.thumbnailKey.endsWith(".svg");
    return new Response(obj.body, {
      headers: {
        "Content-Type": svg ? "image/svg+xml" : "image/png",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=60",
        // opened directly, an SVG is a document: no scripts, no fetches, only its inline styles
        ...(svg && {
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        }),
      },
    });
  });
}

// Import uncompressed `.drawio` XML (`<mxGraphModel>`) into a board (Phase 4B).
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../lib/access.ts";
import { getDb } from "../../../../../../lib/db.ts";
import { parseDrawioXml } from "../../../../../../lib/drawio.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../../lib/http.ts";
import { sceneElementsChanged } from "../../../../../../lib/live-events.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only access");

    const xml = new TextDecoder().decode(await readBody(req, 2_000_000));
    let imported: ReturnType<typeof parseDrawioXml>;
    try {
      imported = parseDrawioXml(xml);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    if (!imported.length) throw new HttpError(400, "no shapes found in draw.io file");

    const existing = (access.scene.data?.elements ?? []) as Record<string, unknown>[];
    const merged = [...existing, ...imported];
    await db
      .update(schema.scenes)
      .set({
        data: { ...access.scene.data, elements: merged },
        version: sql`${schema.scenes.version} + 1`,
        updatedAt: new Date(),
        updatedBy: user.id,
      })
      .where(eq(schema.scenes.id, sceneId));

    void sceneElementsChanged(sceneId, imported);
    return Response.json({ ok: true, importedCount: imported.length });
  });
}

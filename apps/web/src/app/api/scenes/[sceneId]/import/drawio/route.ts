// Import a `.drawio` file (plain or compressed) into a board (Phase 4B, plan 0004 D1).
import { randomBytes } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../lib/access.ts";
import { getDb } from "../../../../../../lib/db.ts";
import {
  expandCompressedDiagrams,
  parseDrawioXml,
  withFreshIds,
} from "../../../../../../lib/drawio.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../../lib/http.ts";
import { sceneElementsChanged } from "../../../../../../lib/live-events.ts";
import { MAX_ELEMENTS } from "../../../../../../lib/scene-data.ts";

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

    const raw = new TextDecoder().decode(await readBody(req, 2_000_000));
    let imported: ReturnType<typeof parseDrawioXml>;
    try {
      const xml = expandCompressedDiagrams(raw, (b) =>
        inflateRawSync(b, { maxOutputLength: 20_000_000 }).toString("utf8"),
      );
      imported = withFreshIds(parseDrawioXml(xml), () => randomBytes(12).toString("base64url"));
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    if (!imported.length) throw new HttpError(400, "no shapes found in draw.io file");

    // append under a row lock, so saves made meanwhile are not overwritten (plan 0004 D1)
    await db.transaction(async (tx) => {
      const [cur] = await tx
        .select({ data: schema.scenes.data })
        .from(schema.scenes)
        .where(and(eq(schema.scenes.id, sceneId), isNull(schema.scenes.deletedAt)))
        .for("update");
      if (!cur) throw new HttpError(404, "not found");
      const existing = (cur.data?.elements ?? []) as Record<string, unknown>[];
      if (existing.length + imported.length > MAX_ELEMENTS)
        throw new HttpError(413, `a board holds at most ${MAX_ELEMENTS} elements`);
      await tx
        .update(schema.scenes)
        .set({
          data: { ...cur.data, elements: [...existing, ...imported] as never },
          version: sql`${schema.scenes.version} + 1`,
          updatedAt: new Date(),
          updatedBy: user.id,
        })
        .where(eq(schema.scenes.id, sceneId));
    });

    void sceneElementsChanged(sceneId, imported);
    return Response.json({ ok: true, importedCount: imported.length });
  });
}

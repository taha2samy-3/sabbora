// PATCH metadata on any board or doc (properties for Bases Table/Kanban, sortOrder for Book chapters).
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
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
import { reindexScene } from "../../../../../lib/search-index.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

const propVal = z.union([
  z.string().max(500),
  z.number(),
  z.boolean(),
  z.array(z.string().max(100)).max(50),
  z.null(),
]);

const patchSchema = z.object({
  sortOrder: z.number().int().min(-10_000).max(100_000).optional(),
  properties: z.record(z.string().max(60), propVal).optional(),
  /** merge with existing properties (default true) */
  merge: z.boolean().optional(),
});

export function PATCH(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only access");

    const parsed = patchSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 32_000))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid metadata");
    const { sortOrder, properties, merge = true } = parsed.data;

    const nextProps = (() => {
      if (properties === undefined) return undefined;
      const base: Record<string, unknown> = merge ? { ...(access.scene.properties ?? {}) } : {};
      for (const [k, v] of Object.entries(properties)) {
        if (v === null || v === "") delete base[k];
        else base[k] = v;
      }
      return base;
    })();

    const [updated] = await db
      .update(schema.scenes)
      .set({
        ...(sortOrder !== undefined ? { sortOrder } : {}),
        ...(nextProps !== undefined ? { properties: nextProps } : {}),
        version: sql`${schema.scenes.version} + 1`,
        updatedAt: new Date(),
        updatedBy: user.id,
      })
      .where(eq(schema.scenes.id, sceneId))
      .returning({
        id: schema.scenes.id,
        sortOrder: schema.scenes.sortOrder,
        properties: schema.scenes.properties,
        version: schema.scenes.version,
      });
    void reindexScene(db, sceneId).catch(() => undefined);
    return Response.json(updated);
  });
}

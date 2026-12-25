// GET/PUT Shared Space Excalidraw Component Libraries (Phase 6).
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { spaceRoleFor } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../lib/http.ts";

type Ctx = { params: Promise<{ spaceId: string }> };

const putSchema = z.object({
  items: z.array(z.record(z.string(), z.unknown())).max(500),
});

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { spaceId } = await params;
    const db = getDb();
    if (!(await spaceRoleFor(db, user, spaceId))) throw new HttpError(404, "not found");
    const [row] = await db
      .select()
      .from(schema.spaceLibraries)
      .where(eq(schema.spaceLibraries.spaceId, spaceId))
      .limit(1);
    return Response.json(
      { items: row?.items ?? [], version: row?.version ?? 0 },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

export function PUT(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { spaceId } = await params;
    const db = getDb();
    const role = await spaceRoleFor(db, user, spaceId);
    if (!role || !canEdit(role)) throw new HttpError(403, "editors only");

    const parsed = putSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4_000_000))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid library payload");
    const [row] = await db
      .insert(schema.spaceLibraries)
      .values({
        spaceId,
        items: parsed.data.items,
        version: 1,
        updatedBy: user.id,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: schema.spaceLibraries.spaceId,
        set: {
          items: parsed.data.items,
          version: sql`${schema.spaceLibraries.version} + 1`,
          updatedBy: user.id,
          updatedAt: new Date(),
        },
      })
      .returning({ version: schema.spaceLibraries.version });

    return Response.json({ ok: true, version: row?.version ?? 1 });
  });
}

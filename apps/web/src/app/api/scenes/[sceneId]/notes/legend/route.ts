// The board's note-color legend (what each color means): editors set it. P1.16, ADR 0027.
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../lib/access.ts";
import { getDb } from "../../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../../lib/http.ts";
import { effectiveLegend, legendSchema } from "../../../../../../lib/note-style.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

export function PUT(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only");
    const parsed = legendSchema.safeParse(
      (JSON.parse(new TextDecoder().decode(await readBody(req, 20_000))) as { legend?: unknown })
        ?.legend,
    );
    if (!parsed.success) throw new HttpError(400, "invalid legend");
    await db
      .update(schema.scenes)
      .set({ noteLegend: parsed.data })
      .where(eq(schema.scenes.id, sceneId));
    return Response.json({ legend: effectiveLegend(parsed.data) });
  });
}

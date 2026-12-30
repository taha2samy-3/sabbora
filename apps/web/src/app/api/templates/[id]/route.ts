// DELETE a custom space board template.
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { spaceRoleFor } from "../../../../lib/access.ts";
import { audit } from "../../../../lib/audit.ts";
import { getDb } from "../../../../lib/db.ts";
import { assertSameOrigin, HttpError, handle, requireApiUser } from "../../../../lib/http.ts";
import { clientIp } from "../../../../lib/request-info.ts";
import { deleteObject } from "../../../../lib/storage.ts";

export function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { id } = await ctx.params;
    const db = getDb();
    const [tpl] = await db
      .select({
        id: schema.templates.id,
        spaceId: schema.templates.spaceId,
        data: schema.templates.data,
      })
      .from(schema.templates)
      .where(eq(schema.templates.id, id))
      .limit(1);
    if (!tpl) throw new HttpError(404, "template not found");
    if (!tpl.spaceId) {
      if (user.instanceRole !== "admin") throw new HttpError(403, "admin only");
    } else {
      const role = await spaceRoleFor(db, user, tpl.spaceId);
      if (!canEdit(role)) throw new HttpError(403, "read-only space access");
    }
    await db.delete(schema.templates).where(eq(schema.templates.id, id));
    // its copied pictures go too (boards made from it keep their own copies)
    await Promise.allSettled((tpl.data?.files ?? []).map((f) => deleteObject(f.storageKey)));
    void audit(db, {
      actorType: "user",
      actorId: user.id,
      action: "template.deleted",
      targetType: "template",
      targetId: id,
      ip: clientIp(req.headers),
    }).catch(() => undefined);
    return Response.json({ deleted: true });
  });
}

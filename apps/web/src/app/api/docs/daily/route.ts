// POST /api/docs/daily — opens or creates today's YYYY-MM-DD note in the user's Personal Space/Daily.
import { schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { audit } from "../../../../lib/audit.ts";
import { getDb } from "../../../../lib/db.ts";
import { assertSameOrigin, handle, requireApiUser } from "../../../../lib/http.ts";
import { ensurePersonalSpace } from "../../../../lib/provision.ts";
import { clientIp } from "../../../../lib/request-info.ts";

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const db = getDb();
    const spaceId = await ensurePersonalSpace(db, user.id);
    const today = new Date().toISOString().slice(0, 10);

    // Find or create top-level "Daily" folder inside personal space.
    let [folder] = await db
      .select({ id: schema.collections.id })
      .from(schema.collections)
      .where(
        and(
          eq(schema.collections.spaceId, spaceId),
          eq(schema.collections.name, "Daily"),
          isNull(schema.collections.parentId),
          isNull(schema.collections.deletedAt),
        ),
      )
      .limit(1);

    if (!folder) {
      const fid = newId("collection");
      await db.insert(schema.collections).values({
        id: fid,
        spaceId,
        parentId: null,
        name: "Daily",
        createdBy: user.id,
      });
      folder = { id: fid };
    }

    const [existing] = await db
      .select({ id: schema.scenes.id, title: schema.scenes.title })
      .from(schema.scenes)
      .where(
        and(
          eq(schema.scenes.spaceId, spaceId),
          eq(schema.scenes.collectionId, folder.id),
          eq(schema.scenes.kind, "doc"),
          eq(schema.scenes.title, today),
          isNull(schema.scenes.deletedAt),
        ),
      )
      .limit(1);

    if (existing) {
      return Response.json({ id: existing.id, title: existing.title, created: false });
    }

    const id = newId("scene");
    const body = `# ${today}

## Goals
- [ ] 

## Notes

## Linked Boards

## Action Items
- [ ] 
`;
    await db.insert(schema.scenes).values({
      id,
      spaceId,
      collectionId: folder.id,
      kind: "doc",
      title: today,
      docMd: body,
      properties: { status: "draft", tags: ["daily"] },
      createdBy: user.id,
      updatedBy: user.id,
    });

    void audit(db, {
      actorType: "user",
      actorId: user.id,
      action: "scene.created",
      targetType: "scene",
      targetId: id,
      metadata: { kind: "doc", daily: true },
      ip: clientIp(req.headers),
    }).catch(() => undefined);

    return Response.json({ id, title: today, created: true }, { status: 201 });
  });
}

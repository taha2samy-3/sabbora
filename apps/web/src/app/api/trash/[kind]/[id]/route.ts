// Restore or permanently delete a soft-deleted board or folder.
import { schema } from "@sabbora/db";
import { and, count, eq, isNotNull, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { folderRoleFor } from "../../../../../lib/access.ts";
import { audit } from "../../../../../lib/audit.ts";
import { getDb } from "../../../../../lib/db.ts";
import { assertSameOrigin, HttpError, handle, requireApiUser } from "../../../../../lib/http.ts";
import { deleteObject } from "../../../../../lib/storage.ts";
import { restoreItemOp } from "../../../../../lib/workspace-ops.ts";

type Ctx = { params: Promise<{ kind: string; id: string }> };

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { kind, id } = await params;
    if (kind !== "board" && kind !== "folder") {
      throw new HttpError(400, "kind must be board or folder");
    }
    const res = await restoreItemOp(
      getDb(),
      { user, scope: "write" },
      kind === "board" ? "scene" : "collection",
      id,
    );
    return Response.json(res);
  });
}

export function DELETE(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { kind, id } = await params;
    const db = getDb();

    if (kind === "board") {
      const [scene] = await db
        .select()
        .from(schema.scenes)
        .where(and(eq(schema.scenes.id, id), isNotNull(schema.scenes.deletedAt)))
        .limit(1);
      if (!scene) throw new HttpError(404, "board not found in trash");
      const role = await folderRoleFor(db, user, scene.spaceId, scene.collectionId ?? null);
      if (role !== "owner" && user.instanceRole !== "admin") {
        throw new HttpError(403, "only a board owner or admin can permanently delete it");
      }
      const files = await db
        .select({ storageKey: schema.sceneFiles.storageKey })
        .from(schema.sceneFiles)
        .where(eq(schema.sceneFiles.sceneId, id));
      await db
        .delete(schema.scenes)
        .where(and(eq(schema.scenes.id, id), isNotNull(schema.scenes.deletedAt)));
      // Best-effort object cleanup in SeaweedFS
      const keys = files.map((f) => f.storageKey);
      if (scene.thumbnailKey) keys.push(scene.thumbnailKey);
      await Promise.allSettled(keys.map((k) => deleteObject(k)));
      await audit(db, {
        actorType: "user",
        actorId: user.id,
        action: "scene.purged",
        targetType: "scene",
        targetId: id,
        metadata: { title: scene.title, filesRemoved: keys.length },
      });
      return new Response(null, { status: 204 });
    }

    if (kind === "folder") {
      const [folder] = await db
        .select()
        .from(schema.collections)
        .where(and(eq(schema.collections.id, id), isNotNull(schema.collections.deletedAt)))
        .limit(1);
      if (!folder) throw new HttpError(404, "folder not found in trash");
      const role = await folderRoleFor(db, user, folder.spaceId, folder.parentId ?? null);
      if (role !== "owner" && user.instanceRole !== "admin") {
        throw new HttpError(403, "only a folder owner or admin can permanently delete it");
      }
      const [[subBoards], [subFolders]] = await Promise.all([
        db
          .select({ n: count() })
          .from(schema.scenes)
          .where(and(eq(schema.scenes.collectionId, id), isNull(schema.scenes.deletedAt))),
        db
          .select({ n: count() })
          .from(schema.collections)
          .where(and(eq(schema.collections.parentId, id), isNull(schema.collections.deletedAt))),
      ]);
      if ((subBoards?.n ?? 0) > 0 || (subFolders?.n ?? 0) > 0) {
        throw new HttpError(409, "folder still contains active items");
      }
      await db.delete(schema.collections).where(eq(schema.collections.id, id));
      await audit(db, {
        actorType: "user",
        actorId: user.id,
        action: "collection.purged",
        targetType: "collection",
        targetId: id,
        metadata: { name: folder.name },
      });
      return new Response(null, { status: 204 });
    }

    throw new HttpError(400, "kind must be board or folder");
  });
}

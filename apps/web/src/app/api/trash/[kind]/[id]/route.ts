// Restore or permanently delete a soft-deleted board or folder.
import { schema } from "@sabbora/db";
import { and, count, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { folderRoleFor } from "../../../../../lib/access.ts";
import { audit } from "../../../../../lib/audit.ts";
import { getDb } from "../../../../../lib/db.ts";
import { assertSameOrigin, HttpError, handle, requireApiUser } from "../../../../../lib/http.ts";
import { deleteObject, keys as storageKeys } from "../../../../../lib/storage.ts";
import { folderTrashBatch, restoreItemOp } from "../../../../../lib/workspace-ops.ts";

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
      // the editor's PNG and the server's SVG (ADR 0053) may both exist
      keys.push(storageKeys.thumbnail(id), storageKeys.thumbnailSvg(id));
      await Promise.allSettled(keys.map((k) => deleteObject(k)));
      await audit(db, {
        actorType: "user",
        actorId: user.id,
        action: "scene.purged",
        targetType: "scene",
        targetId: id,
        metadata: { title: scene.title, filesRemoved: files.length },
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
      if (!folder.deletedAt) throw new HttpError(404, "folder not found in trash");
      // the folder goes for good with everything that was deleted together with it
      const batch = await folderTrashBatch(db, {
        id,
        spaceId: folder.spaceId,
        deletedAt: folder.deletedAt,
      });
      const [stillActive] = await db
        .select({ n: count() })
        .from(schema.scenes)
        .where(
          and(
            inArray(schema.scenes.collectionId, batch.folderIds),
            isNull(schema.scenes.deletedAt),
          ),
        );
      if ((stillActive?.n ?? 0) > 0) {
        throw new HttpError(409, "folder still contains active boards; move them out first");
      }
      const keys: string[] = [];
      if (batch.sceneIds.length) {
        const files = await db
          .select({ storageKey: schema.sceneFiles.storageKey })
          .from(schema.sceneFiles)
          .where(inArray(schema.sceneFiles.sceneId, batch.sceneIds));
        keys.push(...files.map((f) => f.storageKey));
        // the editor's PNG and the server's SVG (ADR 0053) may both exist
        for (const sid of batch.sceneIds)
          keys.push(storageKeys.thumbnail(sid), storageKeys.thumbnailSvg(sid));
      }
      await db.transaction(async (tx) => {
        if (batch.sceneIds.length)
          await tx
            .delete(schema.scenes)
            .where(
              and(inArray(schema.scenes.id, batch.sceneIds), isNotNull(schema.scenes.deletedAt)),
            );
        await tx.delete(schema.collections).where(inArray(schema.collections.id, batch.folderIds));
        // folders deleted earlier on their own below these keep a parent that no longer exists:
        // they move to the space root (Restore puts them there)
        await tx
          .update(schema.collections)
          .set({ parentId: null })
          .where(inArray(schema.collections.parentId, batch.folderIds));
      });
      await Promise.allSettled(keys.map((k) => deleteObject(k)));
      await audit(db, {
        actorType: "user",
        actorId: user.id,
        action: "collection.purged",
        targetType: "collection",
        targetId: id,
        metadata: {
          name: folder.name,
          folders: batch.folderIds.length,
          boards: batch.sceneIds.length,
          filesRemoved: keys.length - 2 * batch.sceneIds.length,
        },
      });
      return new Response(null, { status: 204 });
    }

    throw new HttpError(400, "kind must be board or folder");
  });
}

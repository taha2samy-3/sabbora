// GET/POST/DELETE personal bookmarks & saved Split View (Doc | Canvas) workspaces (Phase 4A).
import { schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";
import { and, desc, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { folderRoleFor, sceneForUser } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../lib/http.ts";

const createSchema = z.object({
  kind: z.enum(["board", "doc", "folder", "book", "workspace"]),
  targetId: z.string().min(1).max(140),
  label: z.string().trim().min(1).max(200),
  meta: z
    .object({
      boardId: z.string().max(64).optional(),
      docId: z.string().max(64).optional(),
      splitRatio: z.number().min(0.25).max(0.75).optional(),
      spaceId: z.string().max(64).optional(),
    })
    .optional(),
});

const deleteSchema = z.union([
  z.object({ id: z.string().min(1).max(64) }),
  z.object({
    kind: z.enum(["board", "doc", "folder", "book", "workspace"]),
    targetId: z.string().min(1).max(140),
  }),
]);

export function GET() {
  return handle(async () => {
    const user = await requireApiUser();
    const rows = await getDb()
      .select()
      .from(schema.bookmarks)
      .where(eq(schema.bookmarks.userId, user.id))
      .orderBy(desc(schema.bookmarks.createdAt))
      .limit(100);
    return Response.json(
      {
        bookmarks: rows.map((b) => ({
          id: b.id,
          kind: b.kind,
          targetId: b.targetId,
          label: b.label,
          meta: b.meta ?? {},
          createdAt: b.createdAt.toISOString(),
        })),
      },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = createSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 8192))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid bookmark payload");
    const db = getDb();
    const { kind, targetId, label, meta } = parsed.data;

    // Permission check so users can only bookmark items they actually can view.
    if (kind === "board" || kind === "doc") {
      const access = await sceneForUser(db, user, targetId);
      if (!access) throw new HttpError(404, "target not found");
    } else if (kind === "folder" || kind === "book") {
      const [col] = await db
        .select({ spaceId: schema.collections.spaceId })
        .from(schema.collections)
        .where(eq(schema.collections.id, targetId))
        .limit(1);
      if (!col || !(await folderRoleFor(db, user, col.spaceId, targetId))) {
        throw new HttpError(404, "target not found");
      }
    } else if (kind === "workspace") {
      if (!meta?.boardId || !meta?.docId) {
        throw new HttpError(400, "workspace bookmark requires boardId and docId");
      }
      const [b, d] = await Promise.all([
        sceneForUser(db, user, meta.boardId),
        sceneForUser(db, user, meta.docId),
      ]);
      if (!b || !d) throw new HttpError(404, "workspace target not found");
    }

    const id = newId("bookmark");
    const [row] = await db
      .insert(schema.bookmarks)
      .values({
        id,
        userId: user.id,
        kind,
        targetId,
        label,
        meta: meta ?? {},
      })
      .onConflictDoUpdate({
        target: [schema.bookmarks.userId, schema.bookmarks.kind, schema.bookmarks.targetId],
        set: { label, meta: meta ?? {} },
      })
      .returning({ id: schema.bookmarks.id });

    return Response.json({ id: row?.id ?? id, bookmarked: true }, { status: 201 });
  });
}

export function DELETE(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = deleteSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid delete payload");
    const db = getDb();
    if ("id" in parsed.data) {
      await db
        .delete(schema.bookmarks)
        .where(and(eq(schema.bookmarks.id, parsed.data.id), eq(schema.bookmarks.userId, user.id)));
    } else {
      await db
        .delete(schema.bookmarks)
        .where(
          and(
            eq(schema.bookmarks.userId, user.id),
            eq(schema.bookmarks.kind, parsed.data.kind),
            eq(schema.bookmarks.targetId, parsed.data.targetId),
          ),
        );
    }
    return Response.json({ ok: true, bookmarked: false });
  });
}

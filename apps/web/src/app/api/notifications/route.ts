// GET/PATCH in-app notifications for the signed-in user (Phase 4A).
import { schema } from "@sabbora/db";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../lib/http.ts";

const patchSchema = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ id: z.string().min(1).max(64) }),
]);

export function GET() {
  return handle(async () => {
    const user = await requireApiUser();
    const db = getDb();
    const rows = await db
      .select({
        id: schema.notifications.id,
        kind: schema.notifications.kind,
        title: schema.notifications.title,
        body: schema.notifications.body,
        url: schema.notifications.url,
        readAt: schema.notifications.readAt,
        createdAt: schema.notifications.createdAt,
        actorName: schema.users.name,
      })
      .from(schema.notifications)
      .leftJoin(schema.users, eq(schema.users.id, schema.notifications.actorId))
      .where(eq(schema.notifications.userId, user.id))
      .orderBy(desc(schema.notifications.createdAt))
      .limit(50);

    const unreadCount = rows.reduce((n, r) => n + (r.readAt ? 0 : 1), 0);
    return Response.json(
      {
        unreadCount,
        notifications: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          title: r.title,
          body: r.body,
          url: r.url,
          actorName: r.actorName,
          read: !!r.readAt,
          createdAt: r.createdAt.toISOString(),
        })),
      },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

export function PATCH(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = patchSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid notification payload");
    const db = getDb();
    const now = new Date();
    if ("all" in parsed.data) {
      await db
        .update(schema.notifications)
        .set({ readAt: now })
        .where(and(eq(schema.notifications.userId, user.id), isNull(schema.notifications.readAt)));
    } else {
      await db
        .update(schema.notifications)
        .set({ readAt: now })
        .where(
          and(
            eq(schema.notifications.id, parsed.data.id),
            eq(schema.notifications.userId, user.id),
          ),
        );
    }
    return Response.json({ ok: true });
  });
}

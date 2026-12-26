// GET /api/tasks — cross-doc Markdown task aggregator (access-safe, inline metadata).
// POST /api/tasks — append a new GFM task to an accessible editable doc or today's Daily Note.
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { and, eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { listAccessibleScenes, sceneForUser } from "../../../lib/access.ts";
import { ensureDailyNote } from "../../../lib/daily-note.ts";
import { getDb } from "../../../lib/db.ts";
import { appendDocTask, extractDocTasks, taskAssignedToUser } from "../../../lib/doc-tasks.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../lib/http.ts";
import { reindexScene } from "../../../lib/search-index.ts";

export function GET() {
  return handle(async () => {
    const user = await requireApiUser();
    const db = getDb();
    const accessibleDocs = await listAccessibleScenes(db, user, {
      kind: "doc",
      maxAccessible: 300,
    });

    const items = accessibleDocs.flatMap((r) => {
      const editable = canEdit(r.role);
      const tags = Array.isArray(r.properties?.tags) ? r.properties.tags.map(String) : [];
      return extractDocTasks(r.docMd ?? "")
        .filter((t) => t.text.trim().length > 0) // keep real document `index`, hide blank placeholders
        .map((t) => ({
          docId: r.id,
          docTitle: r.title,
          tags,
          editable,
          updatedAt: r.updatedAt.toISOString(),
          mine: taskAssignedToUser(t.assignees, user, t.assigneeIds),
          ...t,
        }));
    });

    const docs = accessibleDocs
      .filter((r) => canEdit(r.role))
      .slice(0, 50)
      .map((r) => ({ id: r.id, title: r.title }));

    return Response.json(
      { tasks: items, docs, me: { name: user.name } },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

const createSchema = z.object({
  text: z.string().trim().min(1).max(500),
  docId: z.string().min(1).max(64).optional(), // omit or "daily" to append into today's Daily Note
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = createSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid task payload");

    const db = getDb();
    let targetId = parsed.data.docId;
    if (!targetId || targetId === "daily") {
      const daily = await ensureDailyNote(db, user, parsed.data.date);
      targetId = daily.id;
    }

    const access = await sceneForUser(db, user, targetId);
    if (access?.scene.kind !== "doc") throw new HttpError(404, "doc not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only access");

    const nextMd = appendDocTask(access.scene.docMd ?? "", parsed.data.text);
    const updated = await db
      .update(schema.scenes)
      .set({
        docMd: nextMd,
        version: sql`${schema.scenes.version} + 1`,
        updatedAt: new Date(),
        updatedBy: user.id,
      })
      .where(and(eq(schema.scenes.id, targetId), eq(schema.scenes.version, access.scene.version)))
      .returning({ version: schema.scenes.version });

    if (updated.length === 0) {
      throw new HttpError(409, "document changed concurrently; please retry");
    }

    void reindexScene(db, targetId).catch(() => undefined);
    return Response.json({ ok: true, docId: targetId }, { status: 201 });
  });
}

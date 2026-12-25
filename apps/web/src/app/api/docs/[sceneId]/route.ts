// GET/PUT a Markdown Doc stored on the unified `scenes` table (kind = 'doc', ADR 0045).
import { schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import { and, eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { sceneForUser } from "../../../../lib/access.ts";
import { getDb } from "../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../lib/http.ts";
import { diffNewMentions, emitNotifications } from "../../../../lib/mentions.ts";
import { reindexScene } from "../../../../lib/search-index.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

const propVal = z.union([
  z.string().max(500),
  z.number(),
  z.boolean(),
  z.array(z.string().max(100)).max(50),
]);

const updateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  docMd: z.string().max(500_000),
  properties: z.record(z.string().max(60), propVal).optional(),
  expectedVersion: z.number().int().positive().optional(),
  saveCheckpoint: z.boolean().optional(),
});

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const access = await sceneForUser(getDb(), user, sceneId);
    if (access?.scene.kind !== "doc") throw new HttpError(404, "doc not found");
    const s = access.scene;
    return Response.json(
      {
        id: s.id,
        title: s.title,
        docMd: s.docMd ?? "",
        properties: s.properties ?? {},
        version: s.version,
        sortOrder: s.sortOrder,
        role: access.role,
        updatedAt: s.updatedAt.toISOString(),
      },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

export function PUT(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (access?.scene.kind !== "doc") throw new HttpError(404, "doc not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only access");

    const parsed = updateSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 700_000))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid doc payload");
    const { title, docMd, properties, expectedVersion, saveCheckpoint } = parsed.data;

    const result = await db.transaction(async (tx) => {
      const [current] = await tx
        .select({
          id: schema.scenes.id,
          title: schema.scenes.title,
          docMd: schema.scenes.docMd,
          properties: schema.scenes.properties,
          version: schema.scenes.version,
          data: schema.scenes.data,
        })
        .from(schema.scenes)
        .where(and(eq(schema.scenes.id, sceneId), eq(schema.scenes.kind, "doc")))
        .for("update");
      if (!current) throw new HttpError(404, "doc not found");
      if (expectedVersion !== undefined && current.version !== expectedVersion) {
        throw new HttpError(409, "doc was updated by someone else — reload to merge");
      }

      const prevLen = (current.docMd ?? "").length;
      const bigChange = prevLen > 200 && Math.abs(docMd.length - prevLen) / prevLen > 0.3;
      if (saveCheckpoint || bigChange) {
        await tx.insert(schema.sceneVersions).values({
          id: newId("version"),
          sceneId,
          label: saveCheckpoint ? "Manual snapshot" : "Auto-backup before large edit",
          source: saveCheckpoint ? "manual" : "auto",
          data: {
            ...current.data,
            appState: {
              ...current.data.appState,
              docMd: current.docMd ?? "",
              properties: current.properties ?? {},
            },
          },
          actorId: user.id,
        });
      }

      const [updated] = await tx
        .update(schema.scenes)
        .set({
          ...(title !== undefined ? { title } : {}),
          docMd,
          ...(properties !== undefined ? { properties } : {}),
          version: sql`${schema.scenes.version} + 1`,
          updatedAt: new Date(),
          updatedBy: user.id,
        })
        .where(eq(schema.scenes.id, sceneId))
        .returning({ version: schema.scenes.version, updatedAt: schema.scenes.updatedAt });
      return {
        updated,
        prevMd: current.docMd ?? "",
        finalTitle: title ?? current.title,
      };
    });

    void reindexScene(db, sceneId).catch(() => undefined);
    const addedMentions = diffNewMentions(result.prevMd, docMd);
    if (addedMentions.length) {
      void emitNotifications(db, {
        recipientIds: addedMentions,
        actorId: user.id,
        sceneId,
        kind: "mention_doc",
        title: `Mentioned you in “${result.finalTitle}”`,
        body: docMd.slice(0, 180),
        url: `/d/${sceneId}`,
      }).catch(() => undefined);
    }
    return Response.json({
      ok: true,
      version: result.updated?.version ?? access.scene.version + 1,
      updatedAt: result.updated?.updatedAt.toISOString() ?? new Date().toISOString(),
    });
  });
}

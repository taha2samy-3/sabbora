// GET accessible docs (for Split View picker) & POST create a doc from a template (Phase 4A).
import { schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import { and, desc, eq, ilike, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { batchScenesForUser, collectionInSpace, folderRoleFor } from "../../../lib/access.ts";
import { audit } from "../../../lib/audit.ts";
import { getDb } from "../../../lib/db.ts";
import { getDocTemplate } from "../../../lib/doc-templates.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../lib/http.ts";
import { clientIp } from "../../../lib/request-info.ts";

const createSchema = z.object({
  spaceId: z.string().min(1).max(64),
  collectionId: z.string().max(64).nullable().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  template: z.string().max(32).optional(),
});

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
    const spaceId = req.nextUrl.searchParams.get("spaceId")?.trim() ?? "";
    const db = getDb();

    const rows = await db
      .select({
        id: schema.scenes.id,
        title: schema.scenes.title,
        spaceId: schema.scenes.spaceId,
        properties: schema.scenes.properties,
        updatedAt: schema.scenes.updatedAt,
      })
      .from(schema.scenes)
      .where(
        and(
          eq(schema.scenes.kind, "doc"),
          isNull(schema.scenes.deletedAt),
          spaceId ? eq(schema.scenes.spaceId, spaceId) : undefined,
          q ? ilike(schema.scenes.title, `%${q.replace(/[\\%_]/g, "\\$&")}%`) : undefined,
        ),
      )
      .orderBy(desc(schema.scenes.updatedAt))
      .limit(100);

    const accessMap = await batchScenesForUser(
      db,
      user,
      rows.map((r) => r.id),
    );
    const docs = rows
      .filter((r) => accessMap.has(r.id))
      .slice(0, 40)
      .map((r) => ({
        id: r.id,
        title: r.title,
        spaceId: r.spaceId,
        status: typeof r.properties?.status === "string" ? r.properties.status : null,
        role: accessMap.get(r.id)?.role ?? "viewer",
        updatedAt: r.updatedAt.toISOString(),
      }));

    return Response.json({ docs }, { headers: { "cache-control": "no-store" } });
  });
}

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = createSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid create doc payload");
    const db = getDb();
    const folderId = parsed.data.collectionId ?? null;
    if (folderId && !(await collectionInSpace(db, folderId, parsed.data.spaceId))) {
      throw new HttpError(404, "folder not found");
    }
    const role = await folderRoleFor(db, user, parsed.data.spaceId, folderId);
    if (!canEdit(role)) throw new HttpError(403, "read-only access");

    const tpl = getDocTemplate(parsed.data.template);
    const title = parsed.data.title ?? tpl.defaultTitle;
    const id = newId("scene");
    await db.insert(schema.scenes).values({
      id,
      spaceId: parsed.data.spaceId,
      collectionId: folderId,
      kind: "doc",
      title,
      docMd: tpl.body,
      properties: tpl.properties,
      createdBy: user.id,
      updatedBy: user.id,
    });
    void audit(db, {
      actorType: "user",
      actorId: user.id,
      action: "scene.created",
      targetType: "scene",
      targetId: id,
      ip: clientIp(req.headers),
      metadata: { kind: "doc", template: tpl.id },
    }).catch(() => undefined);
    return Response.json({ id, title }, { status: 201 });
  });
}

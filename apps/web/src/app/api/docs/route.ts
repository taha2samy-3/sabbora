// GET accessible docs (for Split View picker) & POST create a doc from a template (Phase 4A).
import { schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import { and, desc, eq, ilike, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  batchScenesForUser,
  collectionInSpace,
  folderRoleFor,
  sceneForUser,
} from "../../../lib/access.ts";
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
import { reindexScene } from "../../../lib/search-index.ts";

const createSchema = z.object({
  spaceId: z.string().min(1).max(64),
  collectionId: z.string().max(64).nullable().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  template: z.string().max(32).optional(),
  /** Graph "New linked note": the new doc links back to this doc/board (viewer access needed). */
  linkTo: z.string().max(64).optional(),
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
    let docMd = tpl.body;
    if (parsed.data.linkTo) {
      const target = await sceneForUser(db, user, parsed.data.linkTo);
      if (!target) throw new HttpError(404, "linked note not found");
      const label = target.scene.title.replace(/[[\]]/g, "") || "Untitled";
      docMd =
        `${tpl.body.trimEnd()}\n\nLinked from [${label}](/s/${parsed.data.linkTo})\n`.trimStart();
    }
    const id = newId("scene");
    await db.insert(schema.scenes).values({
      id,
      spaceId: parsed.data.spaceId,
      collectionId: folderId,
      kind: "doc",
      title,
      docMd,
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
    // index right away so a linked note shows up in the graph/backlinks immediately
    if (parsed.data.linkTo) await reindexScene(db, id).catch(() => undefined);
    return Response.json({ id, title }, { status: 201 });
  });
}

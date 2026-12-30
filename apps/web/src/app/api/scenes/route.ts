// Fast POST /api/scenes for instant client-side board creation with immediate spinner feedback.
import { schema, type TemplateFile } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import { and, eq, isNull, or } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { collectionInSpace, folderRoleFor } from "../../../lib/access.ts";
import { audit } from "../../../lib/audit.ts";
import { getDb } from "../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../lib/http.ts";
import { BUILTIN_TEMPLATES } from "../../../lib/mcp/templates.ts";
import { clientIp } from "../../../lib/request-info.ts";
import { reindexScene } from "../../../lib/search-index.ts";
import { copyTemplateFilesToScene } from "../../../lib/template-files.ts";

const createSchema = z.object({
  spaceId: z.string().min(1).max(64),
  collectionId: z.string().max(64).nullable().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  templateId: z.string().trim().min(1).max(64).optional(),
});

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = createSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid board payload");
    const db = getDb();
    const folderId = parsed.data.collectionId ?? null;
    if (folderId && !(await collectionInSpace(db, folderId, parsed.data.spaceId))) {
      throw new HttpError(404, "folder not found");
    }
    const role = await folderRoleFor(db, user, parsed.data.spaceId, folderId);
    if (!canEdit(role)) throw new HttpError(403, "read-only access");

    let elements: unknown[] = [];
    let templateFiles: TemplateFile[] | undefined;
    let defaultTitle = "Untitled board";
    if (parsed.data.templateId) {
      const builtin = BUILTIN_TEMPLATES.find((t) => t.id === parsed.data.templateId);
      if (builtin) {
        elements = builtin.build(100, 100);
        defaultTitle = builtin.name;
      } else {
        const [custom] = await db
          .select({ name: schema.templates.name, data: schema.templates.data })
          .from(schema.templates)
          .where(
            and(
              eq(schema.templates.id, parsed.data.templateId),
              eq(schema.templates.kind, "template"),
              or(
                eq(schema.templates.spaceId, parsed.data.spaceId),
                isNull(schema.templates.spaceId),
              ),
            ),
          )
          .limit(1);
        if (!custom) throw new HttpError(404, "template not found");
        elements = custom.data?.elements ?? [];
        templateFiles = custom.data?.files;
        defaultTitle = custom.name;
      }
    }

    const id = newId("scene");
    const title = parsed.data.title ?? defaultTitle;
    await db.insert(schema.scenes).values({
      id,
      spaceId: parsed.data.spaceId,
      collectionId: folderId,
      title,
      data: { elements, appState: {} },
      createdBy: user.id,
      updatedBy: user.id,
    });
    if (templateFiles?.length) await copyTemplateFilesToScene(db, id, templateFiles, user.id);
    void reindexScene(db, id).catch(() => undefined);
    // Non-blocking audit insert so creation responds immediately.
    void audit(db, {
      actorType: "user",
      actorId: user.id,
      action: "scene.created",
      targetType: "scene",
      targetId: id,
      metadata: parsed.data.templateId ? { templateId: parsed.data.templateId } : undefined,
      ip: clientIp(req.headers),
    }).catch(() => undefined);

    return Response.json({ id, title }, { status: 201 });
  });
}

// GET built-in + custom board templates; POST snapshot an existing board as a reusable space template.
import { schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { sceneForUser, spaceRoleFor } from "../../../lib/access.ts";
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
import { copyFilesToTemplate } from "../../../lib/template-files.ts";

const createTemplateSchema = z.object({
  sceneId: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(300).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
});

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const spaceId = req.nextUrl.searchParams.get("spaceId")?.trim() || null;
    const db = getDb();
    if (spaceId && !(await spaceRoleFor(db, user, spaceId))) {
      throw new HttpError(403, "no access to space");
    }
    const customRows = await db
      .select({
        id: schema.templates.id,
        spaceId: schema.templates.spaceId,
        name: schema.templates.name,
        description: schema.templates.description,
        tags: schema.templates.tags,
        createdAt: schema.templates.createdAt,
      })
      .from(schema.templates)
      .where(
        and(
          eq(schema.templates.kind, "template"),
          spaceId
            ? or(eq(schema.templates.spaceId, spaceId), isNull(schema.templates.spaceId))
            : isNull(schema.templates.spaceId),
        ),
      )
      .orderBy(desc(schema.templates.createdAt))
      .limit(50);

    return Response.json(
      {
        builtin: BUILTIN_TEMPLATES.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          tags: t.tags,
          custom: false,
        })),
        custom: customRows.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          tags: t.tags ?? [],
          custom: true,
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
    const parsed = createTemplateSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 8192))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid template payload");

    const db = getDb();
    const found = await sceneForUser(db, user, parsed.data.sceneId);
    if (!found) throw new HttpError(404, "board not found");
    const spaceRole = await spaceRoleFor(db, user, found.scene.spaceId);
    if (!canEdit(spaceRole)) throw new HttpError(403, "read-only space access");

    const elements = (found.scene.data?.elements ?? []).filter(
      (e) => !(e as { isDeleted?: boolean } | null)?.isDeleted,
    );
    const id = newId("template");
    const description = parsed.data.description ?? "";
    const tags = parsed.data.tags ?? [];
    // images and Markdown pictures come along, or boards made from it show broken pictures
    const files = await copyFilesToTemplate(db, found.scene.id, id, elements);
    await db.insert(schema.templates).values({
      id,
      spaceId: found.scene.spaceId,
      kind: "template",
      name: parsed.data.name,
      description,
      tags,
      data: { elements, appState: {}, files },
      createdBy: user.id,
    });
    void audit(db, {
      actorType: "user",
      actorId: user.id,
      action: "template.created",
      targetType: "template",
      targetId: id,
      metadata: { sceneId: found.scene.id, elementCount: elements.length },
      ip: clientIp(req.headers),
    }).catch(() => undefined);

    return Response.json({ id, name: parsed.data.name, description, tags }, { status: 201 });
  });
}

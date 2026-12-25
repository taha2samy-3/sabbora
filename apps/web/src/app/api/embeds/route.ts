// GET/POST/DELETE tokenized read-only embeds (`/embed/[token]`, Phase 4B).
import { createHash, randomBytes } from "node:crypto";
import { schema } from "@sabbora/db";
import { canGrant, newId } from "@sabbora/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { sceneForUser } from "../../../lib/access.ts";
import { audit } from "../../../lib/audit.ts";
import { getDb } from "../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../lib/http.ts";

const hashToken = (raw: string) => createHash("sha256").update(raw).digest("hex");

const createSchema = z.object({
  sceneId: z.string().min(1).max(64),
  label: z.string().trim().min(1).max(120).default("Embed"),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const sceneId = req.nextUrl.searchParams.get("sceneId") ?? "";
    if (!sceneId) throw new HttpError(400, "sceneId required");
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access || !canGrant(access.role, "viewer")) throw new HttpError(404, "not found");

    const rows = await db
      .select({
        id: schema.embedLinks.id,
        label: schema.embedLinks.label,
        expiresAt: schema.embedLinks.expiresAt,
        revokedAt: schema.embedLinks.revokedAt,
        createdAt: schema.embedLinks.createdAt,
      })
      .from(schema.embedLinks)
      .where(and(eq(schema.embedLinks.sceneId, sceneId), isNull(schema.embedLinks.revokedAt)))
      .orderBy(desc(schema.embedLinks.createdAt));

    return Response.json({ embeds: rows }, { headers: { "cache-control": "no-store" } });
  });
}

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = createSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid embed payload");
    const db = getDb();
    const access = await sceneForUser(db, user, parsed.data.sceneId);
    if (!access || !canGrant(access.role, "viewer")) throw new HttpError(403, "forbidden");

    const rawToken = `sbe_${randomBytes(24).toString("base64url")}`;
    const id = newId("embedLink");
    const expiresAt = parsed.data.expiresInDays
      ? new Date(Date.now() + parsed.data.expiresInDays * 86_400_000)
      : null;

    await db.insert(schema.embedLinks).values({
      id,
      sceneId: parsed.data.sceneId,
      tokenHash: hashToken(rawToken),
      label: parsed.data.label,
      expiresAt,
      createdBy: user.id,
    });
    await audit(db, {
      actorType: "user",
      actorId: user.id,
      action: "embed.created",
      targetType: "scene",
      targetId: parsed.data.sceneId,
      metadata: { embedId: id, label: parsed.data.label },
    });
    return Response.json(
      {
        id,
        token: rawToken,
        url: `/embed/${rawToken}`,
        expiresAt: expiresAt?.toISOString() ?? null,
      },
      { status: 201 },
    );
  });
}

export function DELETE(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = z
      .object({ id: z.string().min(1).max(64) })
      .safeParse(JSON.parse(new TextDecoder().decode(await readBody(req, 2048))));
    if (!parsed.success) throw new HttpError(400, "invalid delete payload");
    const db = getDb();
    const [row] = await db
      .select()
      .from(schema.embedLinks)
      .where(eq(schema.embedLinks.id, parsed.data.id))
      .limit(1);
    if (!row) throw new HttpError(404, "not found");
    const access = await sceneForUser(db, user, row.sceneId);
    if (!access || !canGrant(access.role, "viewer")) throw new HttpError(403, "forbidden");
    await db
      .update(schema.embedLinks)
      .set({ revokedAt: new Date() })
      .where(eq(schema.embedLinks.id, row.id));
    return Response.json({ ok: true });
  });
}

// GET/POST/DELETE Living Git Sync bindings (Phase 6). Webhook secret is AES-256-GCM encrypted.
import { randomBytes } from "node:crypto";
import { schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { sceneForUser } from "../../../lib/access.ts";
import { audit } from "../../../lib/audit.ts";
import { encrypt } from "../../../lib/crypto.ts";
import { getDb } from "../../../lib/db.ts";
import { getEnv } from "../../../lib/env.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../lib/http.ts";

const createSchema = z.object({
  sceneId: z.string().min(1).max(64),
  repoUrl: z.url().refine((u) => u.startsWith("https://") || u.startsWith("http://")),
  branch: z.string().trim().min(1).max(100).default("main"),
  filePath: z.string().trim().min(1).max(300),
});

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const sceneId = req.nextUrl.searchParams.get("sceneId") ?? "";
    if (!sceneId) throw new HttpError(400, "sceneId required");
    const db = getDb();
    if (!(await sceneForUser(db, user, sceneId))) throw new HttpError(404, "not found");
    const rows = await db
      .select({
        id: schema.gitBindings.id,
        sceneId: schema.gitBindings.sceneId,
        repoUrl: schema.gitBindings.repoUrl,
        branch: schema.gitBindings.branch,
        filePath: schema.gitBindings.filePath,
        lastCommitSha: schema.gitBindings.lastCommitSha,
        lastSyncedAt: schema.gitBindings.lastSyncedAt,
      })
      .from(schema.gitBindings)
      .where(eq(schema.gitBindings.sceneId, sceneId));
    return Response.json({ bindings: rows }, { headers: { "cache-control": "no-store" } });
  });
}

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = createSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid git binding payload");
    const db = getDb();
    const access = await sceneForUser(db, user, parsed.data.sceneId);
    if (!access || !canEdit(access.role)) throw new HttpError(403, "editors only");

    const secret = randomBytes(24).toString("base64url");
    const id = newId("gitBinding");
    const env = getEnv();
    await db.insert(schema.gitBindings).values({
      id,
      spaceId: access.scene.spaceId,
      sceneId: parsed.data.sceneId,
      repoUrl: parsed.data.repoUrl,
      branch: parsed.data.branch,
      filePath: parsed.data.filePath,
      secretEnc: encrypt(secret, env.APP_ENCRYPTION_KEY),
      createdBy: user.id,
    });
    await audit(db, {
      actorType: "user",
      actorId: user.id,
      action: "git.binding_created",
      targetType: "scene",
      targetId: parsed.data.sceneId,
      metadata: { bindingId: id, repoUrl: parsed.data.repoUrl, filePath: parsed.data.filePath },
    });
    return Response.json({ id, secret, webhookUrl: `/api/webhooks/git/${id}` }, { status: 201 });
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
    const [b] = await db
      .select()
      .from(schema.gitBindings)
      .where(eq(schema.gitBindings.id, parsed.data.id))
      .limit(1);
    if (!b) throw new HttpError(404, "not found");
    const access = await sceneForUser(db, user, b.sceneId);
    if (!access || !canEdit(access.role)) throw new HttpError(403, "editors only");
    await db.delete(schema.gitBindings).where(eq(schema.gitBindings.id, b.id));
    return Response.json({ ok: true });
  });
}

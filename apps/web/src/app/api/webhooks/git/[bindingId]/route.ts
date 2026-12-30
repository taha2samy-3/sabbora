// Living Git Sync webhook receiver (GitHub HMAC SHA-256 / GitLab token timing-safe check).
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../lib/access.ts";
import { audit } from "../../../../../lib/audit.ts";
import { decrypt, safeEqual } from "../../../../../lib/crypto.ts";
import { getDb } from "../../../../../lib/db.ts";
import { getEnv } from "../../../../../lib/env.ts";
import {
  buildDiagramPrComment,
  replaceManagedBlock,
  verifyGithubSignature,
} from "../../../../../lib/git-sync.ts";
import { HttpError, handle, readBody } from "../../../../../lib/http.ts";
import { reindexScene } from "../../../../../lib/search-index.ts";

type Ctx = { params: Promise<{ bindingId: string }> };

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const { bindingId } = await params;
    const db = getDb();
    const [binding] = await db
      .select()
      .from(schema.gitBindings)
      .where(eq(schema.gitBindings.id, bindingId))
      .limit(1);
    if (!binding) throw new HttpError(404, "binding not found");

    const rawBytes = await readBody(req, 1_000_000);
    const rawText = new TextDecoder().decode(rawBytes);
    const env = getEnv();
    const secret = decrypt(binding.secretEnc, env.APP_ENCRYPTION_KEY);

    const ghSig = req.headers.get("x-hub-signature-256");
    const glTok = req.headers.get("x-gitlab-token");
    const ok = ghSig
      ? verifyGithubSignature(rawText, ghSig, secret)
      : glTok
        ? safeEqual(glTok, secret)
        : false;
    if (!ok) throw new HttpError(401, "invalid webhook signature");

    let payload: { after?: string; checkout_sha?: string; markdown?: string } = {};
    try {
      payload = JSON.parse(rawText) as typeof payload;
    } catch {
      throw new HttpError(400, "invalid JSON payload");
    }

    const commitSha = payload.after ?? payload.checkout_sha ?? null;
    // the binding acts for the person who made it: only while they can still edit the doc
    const [creator] = binding.createdBy
      ? await db
          .select({
            id: schema.users.id,
            instanceRole: schema.users.instanceRole,
            status: schema.users.status,
          })
          .from(schema.users)
          .where(eq(schema.users.id, binding.createdBy))
          .limit(1)
      : [];
    const access =
      creator?.status === "active" ? await sceneForUser(db, creator, binding.sceneId) : null;
    if (!access) throw new HttpError(404, "linked doc not found");
    if (!canEdit(access.role))
      throw new HttpError(403, "the binding's owner can no longer edit this doc");
    const scene = access.scene;

    if (scene.kind === "doc" && typeof payload.markdown === "string") {
      const markdown = payload.markdown;
      await db.transaction(async (tx) => {
        const [cur] = await tx
          .select({ docMd: schema.scenes.docMd })
          .from(schema.scenes)
          .where(and(eq(schema.scenes.id, scene.id), isNull(schema.scenes.deletedAt)))
          .for("update");
        if (!cur) throw new HttpError(404, "linked doc not found");
        await tx
          .update(schema.scenes)
          .set({
            docMd: replaceManagedBlock(cur.docMd ?? "", markdown),
            version: sql`${schema.scenes.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(schema.scenes.id, scene.id));
      });
      void reindexScene(db, scene.id).catch(() => undefined);
    }

    await db
      .update(schema.gitBindings)
      .set({ lastCommitSha: commitSha, lastSyncedAt: new Date() })
      .where(eq(schema.gitBindings.id, binding.id));
    await audit(db, {
      actorType: "system",
      action: "git.webhook_synced",
      targetType: "scene",
      targetId: scene.id,
      metadata: { bindingId: binding.id, commitSha },
    });

    return Response.json({
      ok: true,
      commitSha,
      prComment: buildDiagramPrComment({
        sceneId: scene.id,
        title: scene.title,
        appUrl: env.APP_URL,
        commitSha,
      }),
    });
  });
}

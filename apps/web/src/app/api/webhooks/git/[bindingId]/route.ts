// Living Git Sync webhook receiver (GitHub HMAC SHA-256 / GitLab token timing-safe check).
import { schema } from "@sabbora/db";
import { eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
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
    const [scene] = await db
      .select()
      .from(schema.scenes)
      .where(eq(schema.scenes.id, binding.sceneId))
      .limit(1);
    if (!scene) throw new HttpError(404, "linked scene not found");

    if (scene.kind === "doc" && typeof payload.markdown === "string") {
      const nextMd = replaceManagedBlock(scene.docMd ?? "", payload.markdown);
      await db
        .update(schema.scenes)
        .set({ docMd: nextMd, version: sql`${schema.scenes.version} + 1`, updatedAt: new Date() })
        .where(eq(schema.scenes.id, scene.id));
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

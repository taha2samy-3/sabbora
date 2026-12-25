// Smart Connections: semantically related Docs & Boards using stored embeddings (Phase 5).
import { schema } from "@sabbora/db";
import { desc, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { batchScenesForUser, sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import {
  computeEmbedding,
  contentHashOf,
  cosineSimilarity,
} from "../../../../../lib/embeddings.ts";
import { getEnv } from "../../../../../lib/env.ts";
import { HttpError, handle, requireApiUser } from "../../../../../lib/http.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

function textOf(scene: {
  title: string;
  kind: string;
  docMd: string | null;
  data: { elements?: unknown[] };
}): string {
  if (scene.kind === "doc") return `${scene.title}\n${scene.docMd ?? ""}`;
  const texts = (scene.data?.elements ?? [])
    .filter((e) => typeof e === "object" && e !== null && (e as { type?: string }).type === "text")
    .map((e) => String((e as { text?: unknown }).text ?? ""))
    .join(" ");
  return `${scene.title}\n${texts}`;
}

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const targetAccess = await sceneForUser(db, user, sceneId);
    if (!targetAccess) throw new HttpError(404, "not found");

    const env = getEnv();
    const embOpts = {
      apiUrl: env.EMBEDDING_API_URL,
      apiKey: env.EMBEDDING_API_KEY,
      model: env.EMBEDDING_MODEL,
    };

    const ensureVec = async (s: {
      id: string;
      title: string;
      kind: string;
      docMd: string | null;
      data: { elements?: unknown[] };
    }) => {
      const txt = textOf(s);
      const hash = contentHashOf(txt);
      const [existing] = await db
        .select()
        .from(schema.docEmbeddings)
        .where(eq(schema.docEmbeddings.sceneId, s.id))
        .limit(1);
      if (existing && existing.contentHash === hash) return existing;
      const computed = await computeEmbedding(txt, embOpts);
      await db
        .insert(schema.docEmbeddings)
        .values({
          sceneId: s.id,
          model: computed.model,
          vector: computed.vector,
          contentHash: hash,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.docEmbeddings.sceneId,
          set: {
            model: computed.model,
            vector: computed.vector,
            contentHash: hash,
            updatedAt: new Date(),
          },
        });
      return { sceneId: s.id, model: computed.model, vector: computed.vector };
    };

    const targetVec = await ensureVec(targetAccess.scene);

    const candidates = await db
      .select({
        id: schema.scenes.id,
        title: schema.scenes.title,
        kind: schema.scenes.kind,
        docMd: schema.scenes.docMd,
        data: schema.scenes.data,
      })
      .from(schema.scenes)
      .where(isNull(schema.scenes.deletedAt))
      .orderBy(desc(schema.scenes.updatedAt))
      .limit(80);

    const accessMap = await batchScenesForUser(
      db,
      user,
      candidates.map((c) => c.id),
    );
    const scored: { id: string; title: string; kind: string; score: number; url: string }[] = [];
    for (const c of candidates) {
      if (c.id === sceneId || !accessMap.has(c.id)) continue;
      const vec = await ensureVec(c);
      if (vec.model !== targetVec.model) continue;
      const score = cosineSimilarity(targetVec.vector, vec.vector);
      if (score > 0.08) {
        scored.push({
          id: c.id,
          title: c.title,
          kind: c.kind,
          score: Number(score.toFixed(3)),
          url: c.kind === "doc" ? `/d/${c.id}` : `/s/${c.id}`,
        });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return Response.json(
      { model: targetVec.model, related: scored.slice(0, 8) },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

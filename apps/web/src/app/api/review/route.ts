// GET due flashcards (auto-syncing `#review` docs) & POST SM-2 rating (Phase 5).
import { schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";
import { and, asc, eq, lte } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { batchScenesForUser, listAccessibleScenes } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../lib/http.ts";
import { extractFlashcards, reviewSm2, type Sm2Quality } from "../../../lib/sm2.ts";

const rateSchema = z.object({
  cardId: z.string().min(1).max(64),
  quality: z.union([z.literal(0), z.literal(3), z.literal(4), z.literal(5)]),
});

export function GET() {
  return handle(async () => {
    const user = await requireApiUser();
    const db = getDb();

    // Discover the user's own accessible docs containing `#review` (access checked before the
    // limit, so a big instance never hides them) and upsert their flashcards
    const docs = await listAccessibleScenes(db, user, { kind: "doc", maxAccessible: 300 });
    const fresh: (typeof schema.reviewCards.$inferInsert)[] = [];
    for (const d of docs) {
      const tags = Array.isArray(d.properties?.tags) ? d.properties.tags.map(String) : [];
      const hasReview = tags.includes("review") || /#review\b/i.test(d.docMd ?? "");
      if (!hasReview) continue;
      for (const fc of extractFlashcards(d.docMd ?? "")) {
        fresh.push({
          id: newId("reviewCard"),
          userId: user.id,
          sceneId: d.id,
          front: fc.front.slice(0, 400),
          back: fc.back.slice(0, 1000),
        });
      }
    }
    // one statement for all new cards (existing ones are left as they are)
    if (fresh.length)
      await db
        .insert(schema.reviewCards)
        .values(fresh.slice(0, 1000))
        .onConflictDoNothing({
          target: [schema.reviewCards.userId, schema.reviewCards.sceneId, schema.reviewCards.front],
        });

    const dueAll = await db
      .select()
      .from(schema.reviewCards)
      .where(and(eq(schema.reviewCards.userId, user.id), lte(schema.reviewCards.dueAt, new Date())))
      .orderBy(asc(schema.reviewCards.dueAt))
      .limit(200);
    // cards stay in the table, but only docs the user can still open (and not deleted) are shown
    const still = await batchScenesForUser(db, user, [
      ...new Set(dueAll.flatMap((c) => (c.sceneId ? [c.sceneId] : []))),
    ]);
    const due = dueAll.filter((c) => c.sceneId && still.has(c.sceneId)).slice(0, 50);

    return Response.json(
      {
        cards: due.map((c) => ({
          id: c.id,
          sceneId: c.sceneId,
          front: c.front,
          back: c.back,
          intervalDays: c.intervalDays,
          repetitions: c.repetitions,
          dueAt: c.dueAt.toISOString(),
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
    const parsed = rateSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid review rating");
    const db = getDb();
    const [card] = await db
      .select()
      .from(schema.reviewCards)
      .where(
        and(eq(schema.reviewCards.id, parsed.data.cardId), eq(schema.reviewCards.userId, user.id)),
      )
      .limit(1);
    if (!card) throw new HttpError(404, "card not found");

    const next = reviewSm2(
      {
        easeFactor: card.easeFactor,
        intervalDays: card.intervalDays,
        repetitions: card.repetitions,
      },
      parsed.data.quality as Sm2Quality,
    );
    await db
      .update(schema.reviewCards)
      .set({
        easeFactor: next.easeFactor,
        intervalDays: next.intervalDays,
        repetitions: next.repetitions,
        dueAt: next.dueAt,
        updatedAt: new Date(),
      })
      .where(eq(schema.reviewCards.id, card.id));

    return Response.json({
      ok: true,
      intervalDays: next.intervalDays,
      dueAt: next.dueAt.toISOString(),
    });
  });
}

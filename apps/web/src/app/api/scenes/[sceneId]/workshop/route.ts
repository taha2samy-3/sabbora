// GET/PATCH live workshop timer & voting state for a board (Phase 4B).
import { schema } from "@sabbora/db";
import { canComment, canEdit, newId } from "@sabbora/shared";
import { and, eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../lib/http.ts";
import { boardEvent } from "../../../../../lib/live-events.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("timer"),
    running: z.boolean(),
    durationSec: z.number().int().min(10).max(3600).default(300),
  }),
  z.object({
    action: z.literal("voting"),
    open: z.boolean(),
    votesPerUser: z.number().int().min(1).max(20).default(3),
  }),
  z.object({
    action: z.literal("vote"),
    elementId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
    delta: z.union([z.literal(1), z.literal(-1)]).default(1),
  }),
  z.object({
    action: z.literal("clear_votes"),
  }),
]);

async function loadState(sceneId: string, viewerId: string) {
  const db = getDb();
  const [session] = await db
    .select()
    .from(schema.workshopSessions)
    .where(eq(schema.workshopSessions.sceneId, sceneId))
    .limit(1);
  const votes = await db
    .select()
    .from(schema.workshopVotes)
    .where(eq(schema.workshopVotes.sceneId, sceneId));

  const totals: Record<string, number> = {};
  const mine: Record<string, number> = {};
  let myTotal = 0;
  for (const v of votes) {
    totals[v.elementId] = (totals[v.elementId] ?? 0) + v.count;
    if (v.userId === viewerId) {
      mine[v.elementId] = v.count;
      myTotal += v.count;
    }
  }
  return {
    timerDurationSec: session?.timerDurationSec ?? 300,
    timerEndsAt: session?.timerEndsAt?.toISOString() ?? null,
    timerRunning: session?.timerRunning ?? false,
    votingOpen: session?.votingOpen ?? false,
    votesPerUser: session?.votesPerUser ?? 3,
    totals,
    mine,
    myTotal,
  };
}

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    if (!(await sceneForUser(getDb(), user, sceneId))) throw new HttpError(404, "not found");
    return Response.json(await loadState(sceneId, user.id), {
      headers: { "cache-control": "no-store" },
    });
  });
}

export function PATCH(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access) throw new HttpError(404, "not found");

    const parsed = patchSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4096))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid workshop payload");
    const cmd = parsed.data;

    if (cmd.action === "vote") {
      if (!canComment(access.role)) throw new HttpError(403, "view-only access");
      // one vote change at a time per person and board, so fast clicks can't pass the limit
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`workshop:${sceneId}:${user.id}`}))`,
        );
        const [session] = await tx
          .select({
            votingOpen: schema.workshopSessions.votingOpen,
            votesPerUser: schema.workshopSessions.votesPerUser,
          })
          .from(schema.workshopSessions)
          .where(eq(schema.workshopSessions.sceneId, sceneId))
          .limit(1);
        if (!session?.votingOpen) throw new HttpError(409, "voting is closed");
        const mine = await tx
          .select({ elementId: schema.workshopVotes.elementId, count: schema.workshopVotes.count })
          .from(schema.workshopVotes)
          .where(
            and(
              eq(schema.workshopVotes.sceneId, sceneId),
              eq(schema.workshopVotes.userId, user.id),
            ),
          );
        const myTotal = mine.reduce((n, v) => n + v.count, 0);
        const currentCount = mine.find((v) => v.elementId === cmd.elementId)?.count ?? 0;
        const nextCount = currentCount + cmd.delta;
        if (nextCount < 0) throw new HttpError(400, "no vote to remove");
        if (cmd.delta > 0 && myTotal + cmd.delta > session.votesPerUser) {
          throw new HttpError(409, `vote limit reached (${session.votesPerUser})`);
        }
        if (nextCount === 0) {
          await tx
            .delete(schema.workshopVotes)
            .where(
              and(
                eq(schema.workshopVotes.sceneId, sceneId),
                eq(schema.workshopVotes.elementId, cmd.elementId),
                eq(schema.workshopVotes.userId, user.id),
              ),
            );
        } else {
          await tx
            .insert(schema.workshopVotes)
            .values({
              id: newId("workshopVote"),
              sceneId,
              elementId: cmd.elementId,
              userId: user.id,
              count: nextCount,
            })
            .onConflictDoUpdate({
              target: [
                schema.workshopVotes.sceneId,
                schema.workshopVotes.elementId,
                schema.workshopVotes.userId,
              ],
              set: { count: nextCount },
            });
        }
      });
    } else {
      if (!canEdit(access.role)) throw new HttpError(403, "editors only");
      if (cmd.action === "timer") {
        const endsAt = cmd.running ? new Date(Date.now() + cmd.durationSec * 1000) : null;
        await db
          .insert(schema.workshopSessions)
          .values({
            sceneId,
            timerDurationSec: cmd.durationSec,
            timerEndsAt: endsAt,
            timerRunning: cmd.running,
            updatedBy: user.id,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: schema.workshopSessions.sceneId,
            set: {
              timerDurationSec: cmd.durationSec,
              timerEndsAt: endsAt,
              timerRunning: cmd.running,
              updatedBy: user.id,
              updatedAt: new Date(),
            },
          });
      } else if (cmd.action === "voting") {
        await db
          .insert(schema.workshopSessions)
          .values({
            sceneId,
            votingOpen: cmd.open,
            votesPerUser: cmd.votesPerUser,
            updatedBy: user.id,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: schema.workshopSessions.sceneId,
            set: {
              votingOpen: cmd.open,
              votesPerUser: cmd.votesPerUser,
              updatedBy: user.id,
              updatedAt: new Date(),
            },
          });
      } else if (cmd.action === "clear_votes") {
        await db.delete(schema.workshopVotes).where(eq(schema.workshopVotes.sceneId, sceneId));
      }
    }

    void boardEvent(sceneId, "workshop");
    return Response.json(await loadState(sceneId, user.id));
  });
}

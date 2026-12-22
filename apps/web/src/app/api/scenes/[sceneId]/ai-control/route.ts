import { canEdit } from "@sabbora/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import { assertSameOrigin, HttpError, handle, requireApiUser } from "../../../../../lib/http.ts";
import { aiStatusChanged } from "../../../../../lib/live-events.ts";
import {
  boardWriteQueue,
  getBoardAiPauseState,
  setBoardAiPaused,
} from "../../../../../lib/mcp/queue.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

const bodySchema = z.object({
  paused: z.boolean(),
  reason: z.string().max(200).optional(),
});

/** Check AI queue / pause state for a board. */
export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const access = await sceneForUser(getDb(), user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    const pause = await getBoardAiPauseState(sceneId);
    return Response.json({
      paused: Boolean(pause),
      reason: pause?.reason ?? null,
      queueDepth: boardWriteQueue.depth(sceneId),
    });
  });
}

/** Pause or resume AI/MCP writes to this board from the editor UI. */
export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const access = await sceneForUser(getDb(), user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only");
    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) throw new HttpError(400, "invalid payload");
    await setBoardAiPaused(sceneId, parsed.data.paused, parsed.data.reason);
    await aiStatusChanged({
      sceneId,
      active: false,
      paused: parsed.data.paused,
      queueDepth: boardWriteQueue.depth(sceneId),
      actorName: user.name,
    });
    return Response.json({
      paused: parsed.data.paused,
      queueDepth: boardWriteQueue.depth(sceneId),
    });
  });
}

// A short-lived ticket for the realtime socket of one board (spec 04 §7, ADR 0031).
import { signTicket } from "@sabbora/shared/ticket";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import { getEnv } from "../../../../../lib/env.ts";
import { assertSameOrigin, HttpError, handle } from "../../../../../lib/http.ts";
import { getCurrentSession } from "../../../../../lib/session.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const current = await getCurrentSession();
    if (current?.kind !== "user") throw new HttpError(401, "not signed in");
    const { sceneId } = await params;
    if (!(await sceneForUser(getDb(), current.user, sceneId)))
      throw new HttpError(404, "not found");
    const ticket = signTicket(
      { sessionId: current.session.id, userId: current.user.id, sceneId },
      getEnv().APP_SECRET,
    );
    return Response.json({ ticket }, { headers: { "cache-control": "no-store" } });
  });
}

// The Teams tab trades the popup's one-time code for its own session (ADR 0033).
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getEnv } from "../../../../lib/env.ts";
import { assertSameOrigin, HttpError, handle } from "../../../../lib/http.ts";
import { redeemHandoff } from "../../../../lib/teams-auth.ts";

const body = z.object({ code: z.string().min(10).max(200) });

export function POST(req: NextRequest) {
  return handle(async () => {
    if (!getEnv().TEAMS_ENABLED) throw new HttpError(404, "Teams is off");
    assertSameOrigin(req);
    const parsed = body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "bad request");
    await redeemHandoff(parsed.data.code);
    return new Response(null, { status: 204 });
  });
}

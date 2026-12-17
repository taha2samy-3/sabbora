// Opening a share link (spec 04 §6.5): sign in first, then the link's role on the board.
import type { NextRequest } from "next/server";
import { getDb } from "../../../lib/db.ts";
import { getEnv } from "../../../lib/env.ts";
import { getCurrentSession } from "../../../lib/session.ts";
import { redeemShareLink } from "../../../lib/sharing.ts";

type Ctx = { params: Promise<{ token: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const { token } = await params;
  const app = getEnv().APP_URL;
  const current = await getCurrentSession();
  if (current?.kind !== "user")
    return Response.redirect(
      `${app}/auth/login?returnTo=${encodeURIComponent(`/join/${token}`)}`,
      303,
    );
  const sceneId = /^[A-Za-z0-9_-]{16,64}$/.test(token)
    ? await redeemShareLink(getDb(), current.user, token)
    : null;
  if (!sceneId)
    return new Response("This link has expired or was turned off. Ask for a new one.", {
      status: 410,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  return Response.redirect(`${app}/s/${sceneId}`, 303);
}

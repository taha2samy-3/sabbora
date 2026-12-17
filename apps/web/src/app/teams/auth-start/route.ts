// The Teams auth popup starts here: sign in (if needed), then come back to auth-end (ADR 0033).
import { NextResponse } from "next/server";
import { getEnv } from "../../../lib/env.ts";

export function GET() {
  const env = getEnv();
  if (!env.TEAMS_ENABLED) return new Response("Teams is off", { status: 404 });
  return NextResponse.redirect(
    `${env.APP_URL}/auth/login?returnTo=${encodeURIComponent("/teams/auth-end")}`,
  );
}

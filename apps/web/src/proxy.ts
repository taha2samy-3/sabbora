// Framing headers at run time (ADR 0033): the same image works with Teams on or off.
import { type NextRequest, NextResponse } from "next/server";
import { frameHeaders } from "./lib/teams.ts";

const teamsEnabled = ["1", "true", "yes", "on"].includes(process.env.TEAMS_ENABLED ?? "");
const headers = Object.entries(frameHeaders(teamsEnabled));

export function proxy(req: NextRequest) {
  const res = NextResponse.next();
  // stored files set their own strict CSP; never replace it
  if (/^\/api\/scenes\/[^/]+\/files\//.test(req.nextUrl.pathname)) return res;
  for (const [k, v] of headers) res.headers.set(k, v);
  return res;
}

export const config = {
  // pages and API answers; static assets can't be framed into anything useful
  matcher: ["/((?!_next/static|_next/image|excalidraw/|favicon.ico).*)"],
};

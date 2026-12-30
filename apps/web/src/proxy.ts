// Framing headers at run time (ADR 0033): the same image works with Teams on or off.
import { type NextRequest, NextResponse } from "next/server";
import { embedFrameAncestors } from "./lib/embeds.ts";
import { frameHeaders } from "./lib/teams.ts";

const teamsEnabled = ["1", "true", "yes", "on"].includes(process.env.TEAMS_ENABLED ?? "");
const headers = Object.entries(frameHeaders(teamsEnabled));
const embedCsp = embedFrameAncestors(process.env.EMBED_FRAME_ANCESTORS);

export function proxy(req: NextRequest) {
  const res = NextResponse.next();
  // stored files set their own strict CSP; never replace it
  if (/^\/api\/scenes\/[^/]+\/files\//.test(req.nextUrl.pathname)) return res;
  // public embeds may be framed only by the origins in EMBED_FRAME_ANCESTORS (never "*")
  if (/^\/embed\//.test(req.nextUrl.pathname)) {
    res.headers.set("Content-Security-Policy", embedCsp);
    res.headers.set("Referrer-Policy", "no-referrer");
    return res;
  }
  for (const [k, v] of headers) res.headers.set(k, v);
  return res;
}

export const config = {
  // pages and API answers; static assets can't be framed into anything useful
  matcher: ["/((?!_next/static|_next/image|excalidraw/|favicon.ico).*)"],
};

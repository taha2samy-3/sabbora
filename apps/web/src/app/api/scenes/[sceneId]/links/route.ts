// Incoming backlinks and outgoing cross-board links for the open board.
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../../../lib/http.ts";
import { getBacklinksForUser, getOutgoingLinksForUser } from "../../../../../lib/search-index.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    if (!(await sceneForUser(db, user, sceneId))) throw new HttpError(404, "not found");
    const [backlinks, outgoing] = await Promise.all([
      getBacklinksForUser(db, user, sceneId),
      getOutgoingLinksForUser(db, user, sceneId),
    ]);
    return Response.json({ backlinks, outgoing }, { headers: { "cache-control": "no-store" } });
  });
}

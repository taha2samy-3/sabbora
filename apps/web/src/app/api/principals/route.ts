// People and groups to share with or add to a group (spec 04 §6.3 autocomplete).
import type { NextRequest } from "next/server";
import { getDb } from "../../../lib/db.ts";
import { handle, requireApiUser } from "../../../lib/http.ts";
import { searchPrincipals } from "../../../lib/sharing.ts";

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
    if (q.length < 1) return Response.json({ results: [] });
    return Response.json({ results: await searchPrincipals(getDb(), user, q) });
  });
}

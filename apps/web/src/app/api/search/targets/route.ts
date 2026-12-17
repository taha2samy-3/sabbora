// Autocomplete for [[board]] and @person in the Markdown editor (P2.6).
import type { NextRequest } from "next/server";
import { getDb } from "../../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../../lib/http.ts";
import { searchBoards, searchPeople } from "../../../../lib/link-targets.ts";

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const kind = req.nextUrl.searchParams.get("kind");
    const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
    if (kind === "board") return Response.json({ results: await searchBoards(getDb(), user, q) });
    if (kind === "person") return Response.json({ results: await searchPeople(getDb(), user, q) });
    throw new HttpError(400, "kind must be board or person");
  });
}

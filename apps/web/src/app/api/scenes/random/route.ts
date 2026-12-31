// Obsidian "Open random note": a random doc or board the user can open.
import { randomInt } from "node:crypto";
import type { NextRequest } from "next/server";
import { listAccessibleScenes } from "../../../../lib/access.ts";
import { getDb } from "../../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../../lib/http.ts";

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const sp = req.nextUrl.searchParams;
    const k = sp.get("kind");
    const kind = k === "doc" || k === "board" ? k : undefined;
    const exclude = sp.get("exclude") ?? "";
    const rows = (await listAccessibleScenes(getDb(), user, { kind, maxAccessible: 300 })).filter(
      (r) => r.id !== exclude,
    );
    if (!rows.length) throw new HttpError(404, "no notes to pick from");
    const pick = rows[randomInt(rows.length)];
    if (!pick) throw new HttpError(404, "no notes to pick from");
    const url = pick.kind === "doc" ? `/d/${pick.id}` : `/s/${pick.id}`;
    return Response.json(
      { id: pick.id, kind: pick.kind, title: pick.title, url },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

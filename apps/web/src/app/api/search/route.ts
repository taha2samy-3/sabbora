// Global search across boards, text elements, Markdown blocks, notes, and comments (Arabic + English).
import type { NextRequest } from "next/server";
import { getDb } from "../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../lib/http.ts";
import { searchBoards } from "../../../lib/link-targets.ts";
import { type SearchHitKind, searchContentPageForUser } from "../../../lib/search-index.ts";

const ALLOWED_TYPES = new Set(["all", "doc", "title", "text", "markdown", "note", "comment"]);

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const sp = req.nextUrl.searchParams;
    const q = (sp.get("q") ?? "").trim().slice(0, 200);
    const rawType = (sp.get("type") ?? "all").trim();
    if (!ALLOWED_TYPES.has(rawType)) {
      throw new HttpError(400, "type must be all, title, text, markdown, note, or comment");
    }
    const spaceId = (sp.get("spaceId") ?? "").trim() || undefined;
    const rawLimit = Number.parseInt(sp.get("limit") ?? "25", 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 25;
    const db = getDb();

    if (!q) {
      if (rawType !== "all" && rawType !== "title") {
        return Response.json(
          { results: [], truncated: false },
          { headers: { "cache-control": "no-store" } },
        );
      }
      const recent = await searchBoards(db, user, "", Math.min(limit, 12));
      return Response.json(
        {
          results: recent.map((b) => ({
            board_id: b.id,
            board_title: b.label,
            element_id: null,
            kind: "title" as SearchHitKind,
            snippet: b.detail,
            url: `/s/${b.id}`,
          })),
          truncated: false,
        },
        { headers: { "cache-control": "no-store" } },
      );
    }

    const kinds: SearchHitKind[] | undefined =
      rawType === "all" ? undefined : [rawType as SearchHitKind];
    const data = await searchContentPageForUser(db, user, q, limit, undefined, {
      kinds,
      spaceId,
    });
    return Response.json(data, { headers: { "cache-control": "no-store" } });
  });
}

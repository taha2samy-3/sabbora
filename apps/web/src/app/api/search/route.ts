// Global search across boards, text elements, Markdown blocks, notes, and comments (Arabic + English).
// Supports Obsidian-style operators: tag:, status:, kind:doc|board.
import { schema } from "@sabbora/db";
import { inArray } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { getDb } from "../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../lib/http.ts";
import { searchBoards } from "../../../lib/link-targets.ts";
import { type SearchHitKind, searchContentPageForUser } from "../../../lib/search-index.ts";
import { matchesPropertyFilters, parseSearchOperators } from "../../../lib/search-operators.ts";

const ALLOWED_TYPES = new Set(["all", "doc", "title", "text", "markdown", "note", "comment"]);

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const sp = req.nextUrl.searchParams;
    const rawQ = (sp.get("q") ?? "").trim().slice(0, 200);
    const parsed = parseSearchOperators(rawQ);
    const hasPropFilter = Boolean(parsed.tag || parsed.status || parsed.sceneKind);
    const rawType = (sp.get("type") ?? "all").trim();
    if (!ALLOWED_TYPES.has(rawType)) {
      throw new HttpError(400, "type must be all, doc, title, text, markdown, note, or comment");
    }
    const spaceId = (sp.get("spaceId") ?? "").trim() || undefined;
    const rawLimit = Number.parseInt(sp.get("limit") ?? "25", 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 25;
    const db = getDb();

    if (!parsed.text && !hasPropFilter) {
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

    if (!parsed.text && hasPropFilter) {
      const recent = await searchBoards(db, user, "", 50);
      const ids = recent.map((b) => b.id);
      const rows = ids.length
        ? await db
            .select({
              id: schema.scenes.id,
              kind: schema.scenes.kind,
              title: schema.scenes.title,
              properties: schema.scenes.properties,
            })
            .from(schema.scenes)
            .where(inArray(schema.scenes.id, ids))
        : [];
      const rowMap = new Map(rows.map((r) => [r.id, r]));
      const results = recent
        .filter((b) => {
          const r = rowMap.get(b.id);
          return r && matchesPropertyFilters(r.properties, r.kind, parsed);
        })
        .slice(0, limit)
        .map((b) => {
          const r = rowMap.get(b.id);
          const isDoc = r?.kind === "doc";
          return {
            board_id: b.id,
            board_title: b.label,
            element_id: null,
            kind: (isDoc ? "doc" : "title") as SearchHitKind,
            snippet: b.detail,
            url: isDoc ? `/d/${b.id}` : `/s/${b.id}`,
          };
        });
      return Response.json(
        { results, truncated: false },
        { headers: { "cache-control": "no-store" } },
      );
    }

    const kinds: SearchHitKind[] | undefined =
      rawType === "all" ? undefined : [rawType as SearchHitKind];
    const data = await searchContentPageForUser(
      db,
      user,
      parsed.text,
      hasPropFilter ? 50 : limit,
      undefined,
      {
        kinds,
        spaceId,
      },
    );
    if (!hasPropFilter) {
      return Response.json(data, { headers: { "cache-control": "no-store" } });
    }
    const ids = [...new Set(data.results.map((r) => r.board_id))];
    const rows = ids.length
      ? await db
          .select({
            id: schema.scenes.id,
            kind: schema.scenes.kind,
            properties: schema.scenes.properties,
          })
          .from(schema.scenes)
          .where(inArray(schema.scenes.id, ids))
      : [];
    const rowMap = new Map(rows.map((r) => [r.id, r]));
    const filtered = data.results
      .filter((hit) => {
        const r = rowMap.get(hit.board_id);
        return r && matchesPropertyFilters(r.properties, r.kind, parsed);
      })
      .slice(0, limit);
    return Response.json(
      { results: filtered, truncated: data.truncated },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

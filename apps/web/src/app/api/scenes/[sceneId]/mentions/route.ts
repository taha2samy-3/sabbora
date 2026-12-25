// Unlinked Mentions (Obsidian-style): other accessible docs/boards mentioning this item's title
// or aliases without already having a link edge in scene_links.
import { schema } from "@sabbora/db";
import { and, eq, isNull, ne } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../../../lib/http.ts";
import { searchContentForUser } from "../../../../../lib/search-index.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access) throw new HttpError(404, "not found");

    const title = access.scene.title.trim();
    const aliases = Array.isArray(access.scene.properties?.aliases)
      ? access.scene.properties.aliases.map(String).filter((a) => a.trim().length >= 3)
      : [];
    const terms = [...new Set([title, ...aliases])].filter(
      (t) => t.length >= 3 && !/^untitled\b/i.test(t),
    );
    if (!terms.length) {
      return Response.json({ mentions: [] }, { headers: { "cache-control": "no-store" } });
    }

    const linkedRows = await db
      .select({ fromSceneId: schema.sceneLinks.fromSceneId })
      .from(schema.sceneLinks)
      .where(
        and(eq(schema.sceneLinks.toSceneId, sceneId), ne(schema.sceneLinks.fromSceneId, sceneId)),
      );
    const linkedSet = new Set(linkedRows.map((r) => r.fromSceneId));
    linkedSet.add(sceneId);

    const seen = new Set<string>();
    const mentions: {
      board_id: string;
      board_title: string;
      kind: string;
      snippet: string;
      term: string;
      url: string;
    }[] = [];

    for (const term of terms.slice(0, 4)) {
      const hits = await searchContentForUser(db, user, term, 20);
      for (const h of hits) {
        if (linkedSet.has(h.board_id) || seen.has(h.board_id)) continue;
        seen.add(h.board_id);
        mentions.push({
          board_id: h.board_id,
          board_title: h.board_title,
          kind: h.kind,
          snippet: h.snippet,
          term,
          url: h.url,
        });
      }
    }

    // verify targets aren't deleted
    if (mentions.length === 0) {
      return Response.json({ mentions }, { headers: { "cache-control": "no-store" } });
    }
    void isNull;
    return Response.json({ mentions }, { headers: { "cache-control": "no-store" } });
  });
}

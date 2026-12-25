// Dual-layer Knowledge Graph endpoint (Global Observatory + Local Graph neighborhood).
import { schema } from "@sabbora/db";
import { inArray } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { getDb } from "../../../lib/db.ts";
import { filterGraph, type GraphNode } from "../../../lib/graph-core.ts";
import { handle, requireApiUser } from "../../../lib/http.ts";
import { getGraphForUser } from "../../../lib/search-index.ts";

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const sp = req.nextUrl.searchParams;
    const spaceId = sp.get("spaceId")?.trim() || undefined;
    const tag = sp.get("tag")?.trim() || undefined;
    const orphansOnly = sp.get("orphans") === "1";
    const focusId = sp.get("focus")?.trim() || undefined;
    const depth = Number.parseInt(sp.get("depth") ?? "1", 10);

    const db = getDb();
    const raw = await getGraphForUser(db, user);
    const ids = raw.nodes.map((n) => n.id);
    const metaRows = ids.length
      ? await db
          .select({
            id: schema.scenes.id,
            kind: schema.scenes.kind,
            spaceId: schema.scenes.spaceId,
            properties: schema.scenes.properties,
          })
          .from(schema.scenes)
          .where(inArray(schema.scenes.id, ids))
      : [];
    const metaById = new Map(metaRows.map((r) => [r.id, r]));

    const enriched: GraphNode[] = raw.nodes.map((n) => {
      const m = metaById.get(n.id);
      const kind = m?.kind === "doc" ? "doc" : "board";
      const props = m?.properties ?? {};
      const status = typeof props.status === "string" && props.status ? props.status : null;
      const tags = Array.isArray(props.tags) ? props.tags.map(String) : [];
      return {
        id: n.id,
        title: n.title,
        kind,
        spaceId: m?.spaceId ?? "",
        status,
        tags,
        url: kind === "doc" ? `/d/${n.id}` : `/s/${n.id}`,
      };
    });

    const filtered = filterGraph(enriched, raw.edges, {
      spaceId,
      tag,
      orphansOnly,
      focusId,
      depth: Number.isFinite(depth) ? depth : 1,
    });
    const allTags = [...new Set(enriched.flatMap((n) => n.tags))].sort();

    return Response.json(
      { ...filtered, allTags, truncated: raw.truncated },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

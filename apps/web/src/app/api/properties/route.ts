// GET /api/properties — access-safe global tag, status, and alias explorer.
import { canEdit } from "@sabbora/shared";
import { listAccessibleScenes } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import { handle, requireApiUser } from "../../../lib/http.ts";

export function GET() {
  return handle(async () => {
    const user = await requireApiUser();
    const db = getDb();
    const accessible = await listAccessibleScenes(db, user, { maxAccessible: 500 });

    const tagCounts = new Map<
      string,
      { count: number; editableCount: number; docs: number; boards: number }
    >();
    const statusCounts = new Map<string, number>();
    const aliases: { alias: string; sceneId: string; title: string; kind: "doc" | "board" }[] = [];

    for (const r of accessible) {
      const editable = canEdit(r.role);
      const props = r.properties ?? {};
      const st = typeof props.status === "string" && props.status ? props.status : "(none)";
      statusCounts.set(st, (statusCounts.get(st) ?? 0) + 1);
      if (Array.isArray(props.tags)) {
        const seenTags = new Set<string>();
        for (const raw of props.tags) {
          const t = String(raw).trim().replace(/^#/, "");
          if (!t || seenTags.has(t)) continue;
          seenTags.add(t);
          const cur = tagCounts.get(t) ?? { count: 0, editableCount: 0, docs: 0, boards: 0 };
          cur.count += 1;
          if (editable) cur.editableCount += 1;
          if (r.kind === "doc") cur.docs += 1;
          else cur.boards += 1;
          tagCounts.set(t, cur);
        }
      }
      if (Array.isArray(props.aliases)) {
        for (const raw of props.aliases) {
          const alias = String(raw).trim();
          if (!alias) continue;
          aliases.push({
            alias,
            sceneId: r.id,
            title: r.title,
            kind: r.kind === "doc" ? "doc" : "board",
          });
        }
      }
    }

    const tags = [...tagCounts.entries()]
      .map(([tag, stats]) => ({ tag, ...stats }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    const statuses = [...statusCounts.entries()]
      .map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count);
    aliases.sort((a, b) => a.alias.localeCompare(b.alias));

    return Response.json(
      { tags, statuses, aliases, totalItems: accessible.length },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

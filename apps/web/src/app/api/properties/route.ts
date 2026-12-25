// GET /api/properties — global tag & property explorer across accessible boards and docs.
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { desc, isNull } from "drizzle-orm";
import { batchScenesForUser } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import { handle, requireApiUser } from "../../../lib/http.ts";

export function GET() {
  return handle(async () => {
    const user = await requireApiUser();
    const db = getDb();
    const rows = await db
      .select({
        id: schema.scenes.id,
        kind: schema.scenes.kind,
        title: schema.scenes.title,
        properties: schema.scenes.properties,
      })
      .from(schema.scenes)
      .where(isNull(schema.scenes.deletedAt))
      .orderBy(desc(schema.scenes.updatedAt))
      .limit(500);

    const access = await batchScenesForUser(
      db,
      user,
      rows.map((r) => r.id),
    );
    const accessible = rows.filter((r) => access.has(r.id));

    const tagCounts = new Map<
      string,
      { count: number; editableCount: number; docs: number; boards: number }
    >();
    const statusCounts = new Map<string, number>();

    for (const r of accessible) {
      const role = access.get(r.id)?.role ?? "viewer";
      const editable = canEdit(role);
      const props = r.properties ?? {};
      const st = typeof props.status === "string" && props.status ? props.status : "(none)";
      statusCounts.set(st, (statusCounts.get(st) ?? 0) + 1);
      if (Array.isArray(props.tags)) {
        for (const raw of props.tags) {
          const t = String(raw).trim().replace(/^#/, "");
          if (!t) continue;
          const cur = tagCounts.get(t) ?? { count: 0, editableCount: 0, docs: 0, boards: 0 };
          cur.count += 1;
          if (editable) cur.editableCount += 1;
          if (r.kind === "doc") cur.docs += 1;
          else cur.boards += 1;
          tagCounts.set(t, cur);
        }
      }
    }

    const tags = [...tagCounts.entries()]
      .map(([tag, stats]) => ({ tag, ...stats }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    const statuses = [...statusCounts.entries()]
      .map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count);

    return Response.json(
      { tags, statuses, totalItems: accessible.length },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

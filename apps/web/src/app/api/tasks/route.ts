// GET /api/tasks — cross-doc Markdown task aggregator across all accessible Docs.
import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import { batchScenesForUser } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import { extractDocTasks } from "../../../lib/doc-tasks.ts";
import { handle, requireApiUser } from "../../../lib/http.ts";

export function GET() {
  return handle(async () => {
    const user = await requireApiUser();
    const db = getDb();
    const rows = await db
      .select({
        id: schema.scenes.id,
        title: schema.scenes.title,
        docMd: schema.scenes.docMd,
        properties: schema.scenes.properties,
      })
      .from(schema.scenes)
      .where(and(eq(schema.scenes.kind, "doc"), isNull(schema.scenes.deletedAt)))
      .orderBy(desc(schema.scenes.updatedAt))
      .limit(200);

    const access = await batchScenesForUser(
      db,
      user,
      rows.map((r) => r.id),
    );
    const items = rows
      .filter((r) => access.has(r.id))
      .flatMap((r) => {
        const editable = canEdit(access.get(r.id)?.role ?? "viewer");
        const tags = Array.isArray(r.properties?.tags) ? r.properties.tags.map(String) : [];
        return extractDocTasks(r.docMd ?? "").map((t) => ({
          docId: r.id,
          docTitle: r.title,
          tags,
          editable,
          ...t,
        }));
      });

    return Response.json({ tasks: items }, { headers: { "cache-control": "no-store" } });
  });
}

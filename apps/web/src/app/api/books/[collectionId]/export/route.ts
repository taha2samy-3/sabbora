// Export a Book Mode folder as mdBook-compatible Markdown bundle (SUMMARY.md + chapters JSON or combined .md).
import { schema } from "@sabbora/db";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { folderRoleFor } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import { buildSummaryMd } from "../../../../../lib/graph-core.ts";
import { HttpError, handle, requireApiUser } from "../../../../../lib/http.ts";

type Ctx = { params: Promise<{ collectionId: string }> };

export function GET(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { collectionId } = await params;
    const db = getDb();
    const [folder] = await db
      .select()
      .from(schema.collections)
      .where(and(eq(schema.collections.id, collectionId), isNull(schema.collections.deletedAt)))
      .limit(1);
    if (!folder) throw new HttpError(404, "folder not found");
    const role = await folderRoleFor(db, user, folder.spaceId, folder.id);
    if (!role) throw new HttpError(404, "folder not found");

    const rows = await db
      .select({
        id: schema.scenes.id,
        kind: schema.scenes.kind,
        title: schema.scenes.title,
        docMd: schema.scenes.docMd,
        sortOrder: schema.scenes.sortOrder,
        properties: schema.scenes.properties,
      })
      .from(schema.scenes)
      .where(and(eq(schema.scenes.collectionId, folder.id), isNull(schema.scenes.deletedAt)))
      .orderBy(asc(schema.scenes.sortOrder), asc(schema.scenes.createdAt));

    const summary = buildSummaryMd(folder.name, rows);
    const format = req.nextUrl.searchParams.get("format") ?? "markdown";
    if (format === "json") {
      return Response.json({
        title: folder.name,
        summary,
        chapters: rows.map((r, i) => ({
          order: i + 1,
          id: r.id,
          title: r.title,
          kind: r.kind,
          properties: r.properties,
          markdown: r.kind === "doc" ? (r.docMd ?? "") : `![[board:${r.id}]]`,
        })),
      });
    }

    const parts = [summary, "---", ""];
    rows.forEach((r, i) => {
      parts.push(`<!-- chapter ${i + 1}: ${r.title} (${r.id}) -->`);
      parts.push(
        r.kind === "doc" ? (r.docMd ?? `# ${r.title}`) : `# ${r.title}\n\n![[board:${r.id}]]`,
      );
      parts.push("", "---", "");
    });
    const safeName = folder.name.replace(/[^\w\u0600-\u06FF-]+/g, "_") || "book";
    return new Response(parts.join("\n"), {
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${safeName}.md"`,
        "cache-control": "no-store",
      },
    });
  });
}

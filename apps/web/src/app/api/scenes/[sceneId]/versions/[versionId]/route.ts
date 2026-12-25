// Preview diff for a saved version and restore it (auto-creates a safety checkpoint first).
import { schema } from "@sabbora/db";
import { and, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../lib/access.ts";
import { getDb } from "../../../../../../lib/db.ts";
import { assertSameOrigin, HttpError, handle, requireApiUser } from "../../../../../../lib/http.ts";
import { restoreVersionOp } from "../../../../../../lib/mcp/board-ops.ts";
import { diffElements } from "../../../../../../lib/version-diff.ts";

type Ctx = { params: Promise<{ sceneId: string; versionId: string }> };

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId, versionId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    const [ver] = await db
      .select({
        id: schema.sceneVersions.id,
        label: schema.sceneVersions.label,
        source: schema.sceneVersions.source,
        data: schema.sceneVersions.data,
        createdAt: schema.sceneVersions.createdAt,
      })
      .from(schema.sceneVersions)
      .where(and(eq(schema.sceneVersions.id, versionId), eq(schema.sceneVersions.sceneId, sceneId)))
      .limit(1);
    if (!ver) throw new HttpError(404, "version not found");
    const diff = diffElements(access.scene.data.elements, ver.data.elements);
    return Response.json(
      {
        id: ver.id,
        label: ver.label,
        source: ver.source,
        created_at: ver.createdAt.toISOString(),
        element_count: ver.data.elements.filter((e) => !(e as { isDeleted?: boolean })?.isDeleted)
          .length,
        diff,
      },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId, versionId } = await params;
    const res = await restoreVersionOp(getDb(), { user, scope: "write" }, sceneId, versionId);
    return Response.json(res);
  });
}

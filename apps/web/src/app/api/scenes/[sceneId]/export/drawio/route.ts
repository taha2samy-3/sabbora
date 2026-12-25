// Export a board to uncompressed `.drawio` XML (diagrams.net compatible, Phase 4B).
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../lib/access.ts";
import { getDb } from "../../../../../../lib/db.ts";
import { exportToDrawioXml } from "../../../../../../lib/drawio.ts";
import { HttpError, handle, requireApiUser } from "../../../../../../lib/http.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const access = await sceneForUser(getDb(), user, sceneId);
    if (!access) throw new HttpError(404, "not found");

    const xml = exportToDrawioXml(
      access.scene.title,
      (access.scene.data?.elements ?? []) as Record<string, unknown>[],
    );
    const safeName = access.scene.title.replace(/[^\w\s-]/g, "").trim() || "sabbora-board";
    return new Response(xml, {
      headers: {
        "content-type": "application/xml; charset=utf-8",
        "content-disposition": `attachment; filename="${safeName}.drawio"`,
        "cache-control": "no-store",
      },
    });
  });
}

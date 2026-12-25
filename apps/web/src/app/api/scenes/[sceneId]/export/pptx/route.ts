// Export a board's frames as a real OOXML PowerPoint (.pptx) deck (Phase 4B).
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../lib/access.ts";
import { getDb } from "../../../../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../../../../lib/http.ts";
import { buildPptx, slidesFromElements } from "../../../../../../lib/zip-and-slides.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const access = await sceneForUser(getDb(), user, sceneId);
    if (!access) throw new HttpError(404, "not found");

    const slides = slidesFromElements(
      access.scene.title,
      (access.scene.data?.elements ?? []) as Record<string, unknown>[],
    );
    const bytes = buildPptx(access.scene.title, slides);
    const safeName = access.scene.title.replace(/[^\w\s-]/g, "").trim() || "sabbora-slides";
    return new Response(Buffer.from(bytes), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "content-disposition": `attachment; filename="${safeName}.pptx"`,
        "cache-control": "no-store",
      },
    });
  });
}

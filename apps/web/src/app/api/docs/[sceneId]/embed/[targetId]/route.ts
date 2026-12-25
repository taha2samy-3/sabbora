// Permission-checked resolver for Obsidian-style transclusions (![[board:...]] / ![[doc:...]]).
// Never leaks metadata when the caller lacks view permission on the target.
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../lib/access.ts";
import { getDb } from "../../../../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../../../../lib/http.ts";
import { orderFrames } from "../../../../../../lib/slides.ts";

type Ctx = { params: Promise<{ sceneId: string; targetId: string }> };

export function GET(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId, targetId } = await params;
    const db = getDb();
    if (!(await sceneForUser(db, user, sceneId))) throw new HttpError(404, "not found");

    const target = await sceneForUser(db, user, targetId);
    if (!target) {
      return Response.json(
        { accessible: false, id: targetId },
        { headers: { "cache-control": "no-store" } },
      );
    }

    const s = target.scene;
    if (s.kind === "doc") {
      const excerpt = (s.docMd ?? "").replace(/^---[\s\S]*?---\s*/, "").slice(0, 320);
      return Response.json(
        {
          accessible: true,
          kind: "doc",
          id: s.id,
          title: s.title,
          excerpt,
          url: `/d/${s.id}`,
        },
        { headers: { "cache-control": "no-store" } },
      );
    }

    const frames = orderFrames(s.data.elements as unknown as Parameters<typeof orderFrames>[0])
      .map((f) => {
        const frame = f as { id?: string; name?: string | null };
        return {
          id: frame.id ?? "",
          name: frame.name?.trim() || "Frame",
        };
      })
      .filter((f) => Boolean(f.id));
    const fragment = req.nextUrl.searchParams.get("fragment");
    const elParam =
      req.nextUrl.searchParams.get("kind") === "element" && fragment ? fragment : null;
    const url = elParam ? `/s/${s.id}?el=${encodeURIComponent(elParam)}` : `/s/${s.id}`;
    return Response.json(
      {
        accessible: true,
        kind: "board",
        id: s.id,
        title: s.title,
        thumbnailUrl: s.thumbnailKey ? `/api/scenes/${s.id}/thumbnail?v=${s.version}` : null,
        frames,
        url,
      },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

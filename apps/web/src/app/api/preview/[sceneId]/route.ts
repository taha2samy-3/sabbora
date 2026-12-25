// Access-checked lightweight preview payload for Obsidian-style hover Page Previews.
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../lib/access.ts";
import { getDb } from "../../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../../lib/http.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

function cleanExcerpt(md: string): string {
  return md
    .replace(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gi, "")
    .replace(/^#+\s*/gm, "")
    .replace(/-{2,}/g, " ")
    .replace(/[`*_>|[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
}

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const access = await sceneForUser(getDb(), user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    const s = access.scene;
    const isDoc = s.kind === "doc";
    const props = s.properties ?? {};
    const status = typeof props.status === "string" && props.status ? props.status : null;
    const tags = Array.isArray(props.tags) ? props.tags.map(String).slice(0, 6) : [];
    const aliases = Array.isArray(props.aliases) ? props.aliases.map(String).slice(0, 4) : [];
    const elementCount = (s.data?.elements ?? []).filter(
      (e) => !(e as { isDeleted?: boolean } | null)?.isDeleted,
    ).length;

    return Response.json(
      {
        id: s.id,
        kind: isDoc ? "doc" : "board",
        title: s.title,
        status,
        tags,
        aliases,
        excerpt: isDoc ? cleanExcerpt(s.docMd ?? "") : "",
        elementCount,
        thumbnailUrl:
          !isDoc && s.thumbnailKey ? `/api/scenes/${s.id}/thumbnail?v=${s.version}` : null,
        url: isDoc ? `/d/${s.id}` : `/s/${s.id}`,
      },
      { headers: { "cache-control": "private, max-age=15" } },
    );
  });
}

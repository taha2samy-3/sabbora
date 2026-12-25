// Incoming backlinks, outgoing links, and broken internal link checker for boards & docs.
import { schema } from "@sabbora/db";
import { and, inArray, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../../../lib/http.ts";
import { getBacklinksForUser, getOutgoingLinksForUser } from "../../../../../lib/search-index.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

const INTERNAL_REF_RE = /\/(?:s|d)\/(scn_[0-9a-z]{20})\b|!\[\[(?:board|doc):(scn_[0-9a-z]{20})/g;

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access) throw new HttpError(404, "not found");

    const [backlinks, outgoing] = await Promise.all([
      getBacklinksForUser(db, user, sceneId),
      getOutgoingLinksForUser(db, user, sceneId),
    ]);

    // Detect broken/deleted internal links referenced from Doc markdown or Board rich-blocks.
    const refIds = new Set<string>();
    const scanText = (text: string) => {
      for (const m of text.matchAll(INTERNAL_REF_RE)) {
        const id = m[1] || m[2];
        if (id && id !== sceneId) refIds.add(id);
      }
    };
    if (access.scene.kind === "doc" && access.scene.docMd) {
      scanText(access.scene.docMd);
    }
    for (const raw of access.scene.data?.elements ?? []) {
      const el = raw as {
        isDeleted?: boolean;
        link?: string | null;
        customData?: { source?: string };
      };
      if (el?.isDeleted) continue;
      if (typeof el?.link === "string") scanText(el.link);
      if (typeof el?.customData?.source === "string") scanText(el.customData.source);
    }

    let broken: { target_id: string }[] = [];
    if (refIds.size > 0) {
      const existing = await db
        .select({ id: schema.scenes.id })
        .from(schema.scenes)
        .where(and(inArray(schema.scenes.id, [...refIds]), isNull(schema.scenes.deletedAt)));
      const alive = new Set(existing.map((r) => r.id));
      broken = [...refIds].filter((id) => !alive.has(id)).map((id) => ({ target_id: id }));
    }

    return Response.json(
      { backlinks, outgoing, broken },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

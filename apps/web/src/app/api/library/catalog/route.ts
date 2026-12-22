// Search the library catalog (ADR 0041). The server fetches and caches the index.
import type { NextRequest } from "next/server";
import { getDb } from "../../../../lib/db.ts";
import { handle, requireApiUser } from "../../../../lib/http.ts";
import { getCatalog, getLibrary } from "../../../../lib/library.ts";
import { searchCatalog } from "../../../../lib/library-core.ts";

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const q = req.nextUrl.searchParams.get("q") ?? "";
    const [catalog, lib] = await Promise.all([getCatalog(), getLibrary(getDb(), user.id)]);
    const installed = new Set(Object.values(lib.sources).map((s) => s.catalogId));
    const hits = searchCatalog(catalog, q).slice(0, 30);
    return Response.json(
      hits.map((e) => ({
        id: e.id,
        name: e.name,
        description: e.description ?? "",
        authors: (e.authors ?? []).map((a) => a.name),
        itemNames: e.itemNames ?? [],
        updated: e.updated ?? null,
        hasPreview: Boolean(e.preview),
        installed: installed.has(e.id),
      })),
    );
  });
}

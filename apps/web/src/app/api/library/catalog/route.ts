// Search the library catalog (ADR 0041). The server fetches and caches the index.
import type { NextRequest } from "next/server";
import { handle, requireApiUser } from "../../../../lib/http.ts";
import { catalogPreviewUrl, getCatalog } from "../../../../lib/library.ts";
import { searchCatalog } from "../../../../lib/library-core.ts";

export function GET(req: NextRequest) {
  return handle(async () => {
    await requireApiUser();
    const q = req.nextUrl.searchParams.get("q") ?? "";
    const hits = searchCatalog(await getCatalog(), q).slice(0, 50);
    return Response.json(hits.map((e) => ({ ...e, previewUrl: catalogPreviewUrl(e.preview) })));
  });
}

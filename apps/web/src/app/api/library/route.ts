// The signed-in person's Excalidraw library (ADR 0041), loaded and saved by the editor.
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "../../../lib/db.ts";
import { assertSameOrigin, HttpError, handle, requireApiUser } from "../../../lib/http.ts";
import { getLibrary, saveFromEditor, sourceIndex } from "../../../lib/library.ts";
import { MAX_LIBRARY_BYTES } from "../../../lib/library-core.ts";

/** the library; `?since=<version>` answers `{ unchanged: true }` when nothing changed */
export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    const lib = await getLibrary(getDb(), user.id);
    const since = Number(req.nextUrl.searchParams.get("since") ?? Number.NaN);
    if (since === lib.version) return Response.json({ unchanged: true, version: lib.version });
    return Response.json(
      // which library each item came from, so the editor's search finds "IT Logos" items too
      { items: lib.items, version: lib.version, sources: Object.fromEntries(sourceIndex(lib)) },
      { headers: { "cache-control": "no-store" } },
    );
  });
}

const saveSchema = z.object({
  items: z.array(z.unknown()).max(2000),
  /** item ids the editor loaded last: ones missing from `items` were deleted there */
  baseIds: z.array(z.string().max(64)).max(4000),
});

export function PUT(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    if (Number(req.headers.get("content-length") ?? 0) > MAX_LIBRARY_BYTES + 64 * 1024)
      throw new HttpError(413, "the library is too big");
    const parsed = saveSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "invalid library");
    const db = getDb();
    const { version } = await saveFromEditor(db, user.id, parsed.data.items, parsed.data.baseIds);
    const lib = await getLibrary(db, user.id);
    return Response.json({ items: lib.items, version });
  });
}

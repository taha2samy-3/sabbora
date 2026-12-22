// Install a library into the signed-in person's library (ADR 0041): from the catalog's
// "Add to Excalidraw" link (#addLibrary=<url>) or by catalog id. The server downloads it.
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "../../../../lib/db.ts";
import { assertSameOrigin, HttpError, handle, requireApiUser } from "../../../../lib/http.ts";
import { getLibrary, installLibrary } from "../../../../lib/library.ts";

const bodySchema = z.object({
  url: z.url().max(2000).optional(),
  catalogId: z.string().max(100).optional(),
});

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success || (!parsed.data.url && !parsed.data.catalogId))
      throw new HttpError(400, "give url or catalogId");
    const db = getDb();
    const done = await installLibrary(db, user.id, parsed.data);
    const lib = await getLibrary(db, user.id);
    return Response.json({
      name: done.name,
      added: done.added.length,
      skipped: done.skipped,
      items: lib.items,
      version: lib.version,
    });
  });
}

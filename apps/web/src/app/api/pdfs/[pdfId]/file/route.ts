// Permission-checked PDF byte stream proxy from SeaweedFS (Phase 5 PDF++).
import { schema } from "@sabbora/db";
import { and, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { folderRoleFor } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../../../lib/http.ts";
import { getObject } from "../../../../../lib/storage.ts";

type Ctx = { params: Promise<{ pdfId: string }> };

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { pdfId } = await params;
    const db = getDb();
    const [doc] = await db
      .select()
      .from(schema.pdfDocuments)
      .where(and(eq(schema.pdfDocuments.id, pdfId), isNull(schema.pdfDocuments.deletedAt)))
      .limit(1);
    if (!doc || !(await folderRoleFor(db, user, doc.spaceId, doc.collectionId ?? null))) {
      throw new HttpError(404, "not found");
    }
    const obj = await getObject(doc.storageKey);
    if (!obj) throw new HttpError(404, "file missing");
    return new Response(obj.body, {
      headers: {
        "content-type": "application/pdf",
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=3600",
      },
    });
  });
}

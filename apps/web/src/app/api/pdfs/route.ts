// GET/POST reference PDF documents stored in SeaweedFS (Phase 5 PDF++).
import { schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import { desc, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { collectionInSpace, folderRoleFor } from "../../../lib/access.ts";
import { getDb } from "../../../lib/db.ts";
import { assertSameOrigin, HttpError, handle, requireApiUser } from "../../../lib/http.ts";
import { keys, putObject } from "../../../lib/storage.ts";

const MAX_PDF_BYTES = 25 * 1024 * 1024;

export function GET() {
  return handle(async () => {
    const user = await requireApiUser();
    const db = getDb();
    const rows = await db
      .select()
      .from(schema.pdfDocuments)
      .where(isNull(schema.pdfDocuments.deletedAt))
      .orderBy(desc(schema.pdfDocuments.createdAt))
      .limit(100);

    const visible = [];
    for (const r of rows) {
      if (await folderRoleFor(db, user, r.spaceId, r.collectionId ?? null)) {
        visible.push({
          id: r.id,
          spaceId: r.spaceId,
          title: r.title,
          sizeBytes: r.sizeBytes,
          createdAt: r.createdAt.toISOString(),
        });
      }
    }
    return Response.json({ pdfs: visible }, { headers: { "cache-control": "no-store" } });
  });
}

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const form = await req.formData();
    const spaceId = String(form.get("spaceId") ?? "");
    const folderRaw = String(form.get("collectionId") ?? "").trim();
    const collectionId = folderRaw || null;
    const titleRaw = String(form.get("title") ?? "").trim();
    const file = form.get("file");

    if (!spaceId) throw new HttpError(400, "spaceId required");
    if (!(file instanceof File)) throw new HttpError(400, "PDF file required");
    if (file.size === 0 || file.size > MAX_PDF_BYTES) {
      throw new HttpError(400, "PDF size must be between 1 byte and 25 MB");
    }

    const db = getDb();
    if (collectionId && !(await collectionInSpace(db, collectionId, spaceId))) {
      throw new HttpError(404, "folder not found");
    }
    const role = await folderRoleFor(db, user, spaceId, collectionId);
    if (!canEdit(role)) throw new HttpError(403, "read-only access");

    const bytes = new Uint8Array(await file.arrayBuffer());
    // Magic-byte validation: "%PDF-" (0x25 0x50 0x44 0x46 0x2d)
    const head = new TextDecoder().decode(bytes.subarray(0, 5));
    if (head !== "%PDF-") {
      throw new HttpError(400, "file is not a valid PDF document");
    }

    const id = newId("pdfDoc");
    const storageKey = keys.pdfDoc(id);
    await putObject(storageKey, bytes, "application/pdf");

    const title = (titleRaw || file.name.replace(/\.pdf$/i, "") || "Reference PDF").slice(0, 200);
    await db.insert(schema.pdfDocuments).values({
      id,
      spaceId,
      collectionId,
      title,
      storageKey,
      sizeBytes: bytes.byteLength,
      createdBy: user.id,
    });
    return Response.json(
      { id, title, sizeBytes: bytes.byteLength, url: `/pdf/${id}` },
      { status: 201 },
    );
  });
}

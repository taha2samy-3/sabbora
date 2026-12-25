// GET/POST page-level annotations on a PDF++ document (Phase 5).
import { schema } from "@sabbora/db";
import { canComment, newId } from "@sabbora/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { folderRoleFor } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../lib/http.ts";

type Ctx = { params: Promise<{ pdfId: string }> };

const createSchema = z.object({
  page: z.number().int().min(1).max(10_000),
  quote: z.string().trim().max(2000).default(""),
  note: z.string().trim().max(2000).default(""),
  color: z.enum(["amber", "emerald", "sky", "rose"]).default("amber"),
});

async function loadPdf(
  pdfId: string,
  user: { id: string; instanceRole: "admin" | "member" | "guest" },
) {
  const db = getDb();
  const [doc] = await db
    .select()
    .from(schema.pdfDocuments)
    .where(and(eq(schema.pdfDocuments.id, pdfId), isNull(schema.pdfDocuments.deletedAt)))
    .limit(1);
  if (!doc) return null;
  const role = await folderRoleFor(db, user, doc.spaceId, doc.collectionId ?? null);
  return role ? { doc, role } : null;
}

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { pdfId } = await params;
    if (!(await loadPdf(pdfId, user))) throw new HttpError(404, "not found");
    const rows = await getDb()
      .select()
      .from(schema.pdfAnnotations)
      .where(eq(schema.pdfAnnotations.pdfId, pdfId))
      .orderBy(asc(schema.pdfAnnotations.page), asc(schema.pdfAnnotations.createdAt));
    return Response.json({ annotations: rows }, { headers: { "cache-control": "no-store" } });
  });
}

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { pdfId } = await params;
    const found = await loadPdf(pdfId, user);
    if (!found) throw new HttpError(404, "not found");
    if (!canComment(found.role)) throw new HttpError(403, "view-only access");

    const parsed = createSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 16_384))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid annotation");
    if (!parsed.data.quote && !parsed.data.note) {
      throw new HttpError(400, "quote or note is required");
    }

    const id = newId("pdfAnnotation");
    await getDb().insert(schema.pdfAnnotations).values({
      id,
      pdfId,
      page: parsed.data.page,
      quote: parsed.data.quote,
      note: parsed.data.note,
      color: parsed.data.color,
      createdBy: user.id,
    });
    return Response.json(
      { id, citation: `[p.${parsed.data.page}](/pdf/${pdfId}#page=${parsed.data.page})` },
      { status: 201 },
    );
  });
}

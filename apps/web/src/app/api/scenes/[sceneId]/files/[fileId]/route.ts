import { schema } from "@sabbora/db";
import { canEdit } from "@sabbora/shared";
import { and, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../../lib/access.ts";
import { getDb } from "../../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../../lib/http.ts";
import { sniffImageType, svgProblem } from "../../../../../../lib/image-check.ts";
import {
  ALLOWED_FILE_TYPES,
  isValidFileId,
  MAX_FILE_BYTES,
} from "../../../../../../lib/scene-data.ts";
import { getObject, keys, putObject } from "../../../../../../lib/storage.ts";

type Ctx = { params: Promise<{ sceneId: string; fileId: string }> };

async function load(sceneId: string, fileId: string) {
  if (!isValidFileId(fileId)) throw new HttpError(400, "invalid file id");
  const user = await requireApiUser();
  const access = await sceneForUser(getDb(), user, sceneId);
  if (!access) throw new HttpError(404, "not found");
  return { user, access };
}

/** Upload an image used by the board (raw body, Content-Type = image mime). Idempotent per fileId. */
export function PUT(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const { sceneId, fileId } = await params;
    const { user, access } = await load(sceneId, fileId);
    if (!canEdit(access.role)) throw new HttpError(403, "read-only");
    const mimeType = (req.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
    if (!ALLOWED_FILE_TYPES.has(mimeType)) throw new HttpError(415, "unsupported file type");
    const body = await readBody(req, MAX_FILE_BYTES);
    // the bytes must really be the declared image type, and SVGs must be inert
    const actual = sniffImageType(body);
    if (actual !== mimeType) throw new HttpError(415, "file content does not match its type");
    if (actual === "image/svg+xml") {
      const problem = svgProblem(new TextDecoder().decode(body));
      if (problem) throw new HttpError(415, `SVG rejected: ${problem}`);
    }

    const storageKey = keys.sceneFile(sceneId, fileId);
    await putObject(storageKey, body, mimeType);
    await getDb()
      .insert(schema.sceneFiles)
      .values({
        sceneId,
        id: fileId,
        mimeType,
        size: body.byteLength,
        storageKey,
        createdBy: user.id,
      })
      .onConflictDoNothing();
    return Response.json({ ok: true }, { status: 201 });
  });
}

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const { sceneId, fileId } = await params;
    await load(sceneId, fileId);
    const [file] = await getDb()
      .select()
      .from(schema.sceneFiles)
      .where(and(eq(schema.sceneFiles.sceneId, sceneId), eq(schema.sceneFiles.id, fileId)));
    if (!file) throw new HttpError(404, "not found");
    const obj = await getObject(file.storageKey);
    if (!obj) throw new HttpError(404, "not found");
    return new Response(obj.body, {
      headers: {
        "Content-Type": file.mimeType,
        // user-uploaded content (incl. SVG): never render it as a page on our origin
        "Content-Disposition": "attachment",
        "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=31536000, immutable", // fileId is a content hash
      },
    });
  });
}

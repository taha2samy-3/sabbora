// POST /api/scenes/[sceneId]/audio — stores a voice note recording in SeaweedFS (max 10 MB).
import { schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../lib/access.ts";
import { audioMatches } from "../../../../../lib/audio-check.ts";
import { getDb } from "../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../lib/http.ts";
import { keys, putObject } from "../../../../../lib/storage.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/wav", "audio/mpeg"]);

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only access");

    const baseMime = (req.headers.get("content-type") ?? "audio/webm").split(";")[0]?.trim() ?? "";
    if (!ALLOWED_MIME.has(baseMime)) {
      throw new HttpError(400, "unsupported audio type");
    }

    const body = await readBody(req, MAX_BYTES);
    if (body.byteLength < 64) throw new HttpError(400, "empty recording");
    if (!audioMatches(baseMime, body))
      throw new HttpError(415, "the file is not the audio it claims");

    const fileId = `aud_${newId("note").slice(4)}`;
    const storageKey = keys.sceneFile(sceneId, fileId);
    await putObject(storageKey, body, baseMime);

    await db.insert(schema.sceneFiles).values({
      sceneId,
      id: fileId,
      mimeType: baseMime,
      size: body.byteLength,
      storageKey,
      createdBy: user.id,
    });

    return Response.json(
      { fileId, url: `/api/scenes/${sceneId}/audio/${fileId}` },
      { status: 201 },
    );
  });
}

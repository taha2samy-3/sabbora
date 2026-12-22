import { canEdit, type SceneElement } from "@sabbora/shared";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../lib/access.ts";
import { getDb } from "../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../lib/http.ts";
import { MAX_SCENE_BYTES, saveSceneSchema } from "../../../../lib/scene-data.ts";
import { mergeIntoScene } from "../../../../lib/scene-save.ts";
import { reindexScene } from "../../../../lib/search-index.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

/**
 * Read the latest saved elements for a board so a newly connected or reconnected editor catches
 * up on writes (e.g. MCP/AI edits) made between initial page render and Socket.IO room join.
 */
export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    return Response.json({
      version: access.scene.version,
      elements: access.scene.data.elements ?? [],
    });
  });
}

/**
 * Save a board. Several editors save the same board: what one sends is merged into what is
 * stored, element by element (higher version wins, deletes leave tombstones; ADR 0031).
 */
export function PUT(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const db = getDb();
    const access = await sceneForUser(db, user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    if (!canEdit(access.role)) throw new HttpError(403, "read-only");

    const raw = await readBody(req, MAX_SCENE_BYTES);
    const parsed = saveSceneSchema.safeParse(JSON.parse(new TextDecoder().decode(raw)));
    if (!parsed.success) throw new HttpError(400, "invalid scene payload");
    const { elements, appState } = parsed.data;

    const { version } = await mergeIntoScene(
      db,
      sceneId,
      user.id,
      elements as SceneElement[],
      appState,
    );
    void reindexScene(db, sceneId).catch(() => undefined);
    return Response.json({ version });
  });
}

// Server-rendered board thumbnails (ADR 0053). Boards changed without a browser (MCP tools, version
// restore) used to keep a stale editor PNG or none at all. After such a save we render a schematic
// SVG from the stored elements and point `thumbnailKey` at it; the editor's sharper PNG (ADR 0021)
// replaces it the next time someone opens the board. Best-effort and debounced per board.
import "server-only";
import { type DbLike, schema } from "@sabbora/db";
import { and, eq, isNull } from "drizzle-orm";
import { keys, putObject } from "./storage.ts";
import { renderThumbnailSvg, safeColor } from "./thumbnail-svg.ts";

const DEBOUNCE_MS = 1500;

const g = globalThis as unknown as {
  __sabboraThumbTimers?: Map<string, ReturnType<typeof setTimeout>>;
};
g.__sabboraThumbTimers ??= new Map();
const timers = g.__sabboraThumbTimers;

/** Render the board's SVG thumbnail now. Exported for tests and callers that want to await it. */
export async function renderServerThumbnail(db: DbLike, sceneId: string): Promise<void> {
  const [scene] = await db
    .select({
      kind: schema.scenes.kind,
      data: schema.scenes.data,
      thumbnailKey: schema.scenes.thumbnailKey,
    })
    .from(schema.scenes)
    .where(and(eq(schema.scenes.id, sceneId), isNull(schema.scenes.deletedAt)))
    .limit(1);
  if (scene?.kind !== "board") return;
  const svg = renderThumbnailSvg(scene.data.elements ?? [], {
    background: safeColor(scene.data.appState?.viewBackgroundColor, "#ffffff"),
  });
  if (!svg) {
    // nothing left to draw: drop a stale picture rather than show deleted content
    if (scene.thumbnailKey)
      await db
        .update(schema.scenes)
        .set({ thumbnailKey: null })
        .where(eq(schema.scenes.id, sceneId));
    return;
  }
  const key = keys.thumbnailSvg(sceneId);
  await putObject(key, new TextEncoder().encode(svg), "image/svg+xml");
  if (scene.thumbnailKey !== key)
    await db.update(schema.scenes).set({ thumbnailKey: key }).where(eq(schema.scenes.id, sceneId));
}

/** Schedule a thumbnail refresh; bursts of saves to one board render once. Never throws. */
export function refreshServerThumbnail(db: DbLike, sceneId: string): void {
  const prev = timers.get(sceneId);
  if (prev) clearTimeout(prev);
  const t = setTimeout(() => {
    timers.delete(sceneId);
    void renderServerThumbnail(db, sceneId).catch((err) =>
      console.warn(`thumbnail for ${sceneId} failed:`, (err as Error).message),
    );
  }, DEBOUNCE_MS);
  t.unref?.();
  timers.set(sceneId, t);
}

// Writing elements into a stored board (ADR 0031): merged element by element, higher version wins,
// deletes leave tombstones. The editor's autosave and the MCP server both write through here.
import { type DbLike, schema } from "@sabbora/db";
import { mergeElements, type SceneElement } from "@sabbora/shared";
import { eq, sql } from "drizzle-orm";
import { HttpError } from "./http.ts";
import { pickAppState } from "./scene-data.ts";

export async function mergeIntoScene(
  db: DbLike,
  sceneId: string,
  userId: string,
  elements: SceneElement[],
  appState?: Record<string, unknown>,
): Promise<{ version: number; elements: SceneElement[] }> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ data: schema.scenes.data })
      .from(schema.scenes)
      .where(eq(schema.scenes.id, sceneId))
      .for("update");
    if (!current) throw new HttpError(404, "not found");
    const merged = mergeElements(
      current.data.elements as SceneElement[],
      current.data.tombstones ?? [],
      elements,
      Date.now(),
    );
    const [row] = await tx
      .update(schema.scenes)
      .set({
        data: {
          elements: merged.elements,
          appState: appState ? pickAppState(appState) : current.data.appState,
          tombstones: merged.tombstones,
        },
        version: sql`${schema.scenes.version} + 1`,
        updatedAt: new Date(),
        updatedBy: userId,
      })
      .where(eq(schema.scenes.id, sceneId))
      .returning({ version: schema.scenes.version });
    return { version: row?.version ?? 0, elements: merged.elements as SceneElement[] };
  });
}

// Files that travel with board templates (plan 0004 D3). Images and Markdown pictures belong to
// one board (scenes/<id>/files/<fileId>); a template copies them into its own storage when it is
// saved, and a board made from it gets its own copies, so the pictures never go missing.
import "server-only";
import { type DbLike, schema, type TemplateFile } from "@sabbora/db";
import { and, eq, inArray } from "drizzle-orm";
import { getObject, putObject } from "./storage.ts";

export const MAX_TEMPLATE_FILES = 60;

/** The file ids the live image elements use (each once). */
export function fileIdsOf(elements: readonly unknown[]): string[] {
  const ids = new Set<string>();
  for (const e of elements as { type?: unknown; fileId?: unknown; isDeleted?: unknown }[]) {
    if (e?.type === "image" && typeof e.fileId === "string" && e.fileId && !e.isDeleted)
      ids.add(e.fileId);
  }
  return [...ids];
}

const templateKey = (templateId: string, fileId: string) =>
  `templates/${templateId}/files/${fileId}`;

async function readAll(stream: ReadableStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Copy a board's files used by `elements` into the template's storage. */
export async function copyFilesToTemplate(
  db: DbLike,
  sceneId: string,
  templateId: string,
  elements: readonly unknown[],
): Promise<TemplateFile[]> {
  const ids = fileIdsOf(elements).slice(0, MAX_TEMPLATE_FILES);
  if (!ids.length) return [];
  const rows = await db
    .select()
    .from(schema.sceneFiles)
    .where(and(eq(schema.sceneFiles.sceneId, sceneId), inArray(schema.sceneFiles.id, ids)));
  const out: TemplateFile[] = [];
  for (const r of rows) {
    const obj = await getObject(r.storageKey);
    if (!obj) continue;
    const key = templateKey(templateId, r.id);
    await putObject(key, await readAll(obj.body), r.mimeType);
    out.push({ id: r.id, mimeType: r.mimeType, size: r.size, storageKey: key });
  }
  return out;
}

/** Give a new board its own copies of a template's files. */
export async function copyTemplateFilesToScene(
  db: DbLike,
  sceneId: string,
  files: readonly TemplateFile[] | undefined,
  userId: string,
): Promise<number> {
  let n = 0;
  for (const f of (files ?? []).slice(0, MAX_TEMPLATE_FILES)) {
    const obj = await getObject(f.storageKey);
    if (!obj) continue;
    const key = `scenes/${sceneId}/files/${f.id}`;
    await putObject(key, await readAll(obj.body), f.mimeType);
    await db
      .insert(schema.sceneFiles)
      .values({
        sceneId,
        id: f.id,
        mimeType: f.mimeType,
        size: f.size,
        storageKey: key,
        createdBy: userId,
      })
      .onConflictDoNothing();
    n++;
  }
  return n;
}

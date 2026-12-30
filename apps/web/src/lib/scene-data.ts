// Validation for board payloads coming from the editor. Pure + unit tested.
import { z } from "zod";

export const MAX_SCENE_BYTES = 25 * 1024 * 1024;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024; // 960 px PNG previews (plan 0004 A2)
export const MAX_ELEMENTS = 50_000;

/** Image types the editor may store. SVG is allowed but always served as a download (see files route). */
export const ALLOWED_FILE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "image/avif",
]);

/** Only these appState keys are persisted with the board; the rest is per-user UI state. */
const PERSISTED_APP_STATE = [
  "viewBackgroundColor",
  "gridSize",
  "gridStep",
  "gridModeEnabled",
] as const;

const element = z.looseObject({ id: z.string().min(1).max(100), type: z.string().min(1).max(50) });

export const saveSceneSchema = z.object({
  baseVersion: z.int().positive().optional(),
  elements: z.array(element).max(MAX_ELEMENTS),
  appState: z.record(z.string(), z.unknown()).default({}),
  delta: z.boolean().optional(),
});

export function pickAppState(appState: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of PERSISTED_APP_STATE) if (appState[k] !== undefined) out[k] = appState[k];
  return out;
}

/** Excalidraw fileIds are hex/base64url-ish content hashes. Reject anything path-like. */
export const isValidFileId = (id: string) => /^[A-Za-z0-9_-]{8,128}$/.test(id);

/** fileIds referenced by image elements (used to know which files a board needs). */
export function referencedFileIds(elements: unknown[]): string[] {
  const ids = new Set<string>();
  for (const el of elements) {
    const e = el as { type?: unknown; fileId?: unknown; isDeleted?: unknown };
    if (e.type === "image" && typeof e.fileId === "string" && !e.isDeleted) ids.add(e.fileId);
  }
  return [...ids];
}

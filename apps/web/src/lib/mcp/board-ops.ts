// What the MCP tools do to boards (ADR 0034+). Every call runs as the token's user, through the
// same access rules as the app: sceneAccess for boards, folder roles for creating, plus optional
// token scope limits, per-board serialization queue, checkpoints, and image deduplication.
import "server-only";
import { createHash } from "node:crypto";
import { type DbLike, type SceneData, schema } from "@sabbora/db";
import { folderChain } from "@sabbora/db/access";
import {
  canComment,
  canEdit,
  mergeElements,
  newId,
  type Role,
  type SceneElement,
} from "@sabbora/shared";
import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import { folderRoleFor, sceneForUser } from "../access.ts";
import { audit } from "../audit.ts";
import { boardLink } from "../board-links.ts";
import { getEnv } from "../env.ts";
import { HttpError } from "../http.ts";
import { sniffImageType, svgProblem, svgWarnings } from "../image-check.ts";
import { aiStatusChanged, sceneElementsChanged } from "../live-events.ts";
import { createNoteSchema, MAX_NOTES_PER_SCENE } from "../notes.ts";
import { ALLOWED_FILE_TYPES, MAX_FILE_BYTES } from "../scene-data.ts";
import { mergeIntoScene } from "../scene-save.ts";
import { reindexScene } from "../search-index.ts";
import { refreshServerThumbnail } from "../server-thumbnail.ts";
import { getObject, keys, putObject } from "../storage.ts";
import {
  ensureFolderPathOp,
  findFolderByPath,
  getBoardLocation,
  isWithinTokenScope,
  type TokenScopeLimits,
} from "../workspace-ops.ts";
import { type El, placeOnTop } from "./elements.ts";
import { fitWithin, imageSize } from "./image-size.ts";
import { boardWriteQueue, isBoardAiPaused, QueueError } from "./queue.ts";
import { restorePlan } from "./restore-plan.ts";

export type Actor = {
  user: { id: string; name: string; email: string; instanceRole: string };
  scope: "read" | "write";
  tokenId?: string;
} & TokenScopeLimits;

export const MAX_ELEMENTS_PER_CALL = 500;

/** The board, if the actor (and any token scope restrictions) may access it. */
export async function openBoard(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  need: "view" | "edit" | "comment" = "view",
) {
  const access = await sceneForUser(db, actor.user, sceneId);
  if (!access) throw new HttpError(404, `board ${sceneId} not found, or you have no access`);
  if (
    actor.allowedSpaceIds?.length ||
    actor.allowedCollectionIds?.length ||
    actor.allowedSceneIds?.length
  ) {
    const chain = await folderChain(db, access.scene.collectionId);
    if (
      !isWithinTokenScope(actor, {
        spaceId: access.scene.spaceId,
        folderChainIds: chain,
        sceneId: access.scene.id,
      })
    ) {
      throw new HttpError(403, "this token is scoped to a different space, folder, or board");
    }
  }
  if (need !== "view" && actor.scope !== "write")
    throw new HttpError(403, "this token is read-only");
  if (need !== "view" && (await isBoardAiPaused(sceneId)))
    throw new HttpError(423, "AI edits are currently paused on this board by a user");
  if (need === "edit" && !canEdit(access.role))
    throw new HttpError(
      403,
      `you can only ${access.role === "commenter" ? "comment on" : "view"} this board`,
    );
  if (need === "comment" && !canComment(access.role))
    throw new HttpError(403, "you can only view this board");
  return access;
}

export const liveElements = (scene: { data: { elements: unknown[] } }) =>
  (scene.data.elements as El[]).filter((e) => !e.isDeleted);

/**
 * Atomic, serialized board mutation: acquires the per-board queue slot, checks access once,
 * locks the scene row once (`FOR UPDATE`), computes changes, persists, broadcasts once via
 * Valkey, and reindexes search/backlinks asynchronously.
 */
export async function mutateBoard<R>(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  toolName: string,
  fn: (ctx: { scene: typeof schema.scenes.$inferSelect; elements: El[]; live: El[] }) => Promise<{
    added?: El[];
    changed?: El[];
    result: R;
    checkpointLabel?: string;
    dryRun?: boolean;
  }>,
  opts: { dryRun?: boolean } = {},
): Promise<R> {
  if (opts.dryRun) {
    const access = await openBoard(db, actor, sceneId, "edit");
    const elements = access.scene.data.elements as El[];
    const live = elements.filter((e) => !e.isDeleted);
    return (await fn({ scene: access.scene, elements, live })).result;
  }

  let runResult: { result: R; broadcast: El[]; version: number };
  try {
    const queued = await boardWriteQueue.run(
      sceneId,
      async () => {
        await openBoard(db, actor, sceneId, "edit");
        void aiStatusChanged({
          sceneId,
          active: true,
          tool: toolName,
          queueDepth: boardWriteQueue.depth(sceneId),
          actorName: actor.user.name,
        });
        try {
          return await db.transaction(async (tx) => {
            const [current] = await tx
              .select()
              .from(schema.scenes)
              .where(eq(schema.scenes.id, sceneId))
              .for("update");
            if (!current) throw new HttpError(404, "not found");
            const elements = current.data.elements as El[];
            const live = elements.filter((e) => !e.isDeleted);
            const {
              added = [],
              changed = [],
              result,
              checkpointLabel,
            } = await fn({
              scene: current,
              elements,
              live,
            });
            if (added.length + changed.length > MAX_ELEMENTS_PER_CALL) {
              throw new HttpError(400, `at most ${MAX_ELEMENTS_PER_CALL} elements per call`);
            }
            if (checkpointLabel) {
              await tx.insert(schema.sceneVersions).values({
                id: newId("version"),
                sceneId,
                label: checkpointLabel.slice(0, 200),
                source: "ai",
                data: current.data,
                actorId: actor.user.id,
              });
            }
            const placed = added.length ? placeOnTop(elements, added) : [];
            const outgoing = [...placed, ...changed];
            if (!outgoing.length)
              return { result, broadcast: [] as El[], version: current.version };
            const merged = mergeElements(
              elements as unknown as SceneElement[],
              current.data.tombstones ?? [],
              outgoing as unknown as SceneElement[],
              Date.now(),
            );
            const [row] = await tx
              .update(schema.scenes)
              .set({
                data: {
                  elements: merged.elements,
                  appState: current.data.appState,
                  tombstones: merged.tombstones,
                },
                version: sql`${schema.scenes.version} + 1`,
                updatedAt: new Date(),
                updatedBy: actor.user.id,
              })
              .where(eq(schema.scenes.id, sceneId))
              .returning({ version: schema.scenes.version });
            return { result, broadcast: outgoing, version: row?.version ?? current.version };
          });
        } finally {
          void isBoardAiPaused(sceneId)
            .catch(() => false)
            .then((paused) =>
              aiStatusChanged({
                sceneId,
                active: false,
                queueDepth: Math.max(0, boardWriteQueue.depth(sceneId) - 1),
                paused,
              }),
            );
        }
      },
      { rateKey: `${actor.tokenId ?? actor.user.id}:${sceneId}` },
    );
    runResult = queued.value;
  } catch (e) {
    if (e instanceof QueueError) throw new HttpError(e.status, e.message);
    throw e;
  }

  if (runResult.broadcast.length) {
    await sceneElementsChanged(sceneId, runResult.broadcast);
    void reindexScene(db, sceneId).catch(() => undefined);
    refreshServerThumbnail(db, sceneId);
  }
  return runResult.result;
}

/** add or change elements on a board: merged like an editor's save, then sent to open editors */
export async function writeElements(db: DbLike, actor: Actor, sceneId: string, elements: El[]) {
  if (elements.length > MAX_ELEMENTS_PER_CALL)
    throw new HttpError(400, `at most ${MAX_ELEMENTS_PER_CALL} elements per call`);
  const { version } = await mergeIntoScene(
    db,
    sceneId,
    actor.user.id,
    elements as unknown as SceneElement[],
  );
  await sceneElementsChanged(sceneId, elements);
  void reindexScene(db, sceneId).catch(() => undefined);
  refreshServerThumbnail(db, sceneId);
  return version;
}

/** new elements go on top of everything already there */
export async function addElements(db: DbLike, actor: Actor, sceneId: string, added: El[]) {
  return mutateBoard(db, actor, sceneId, "add_elements", async ({ elements }) => {
    const placed = placeOnTop(elements, added);
    return { changed: placed, result: placed };
  });
}

export async function personalSpaceId(db: DbLike, userId: string) {
  const [space] = await db
    .select({ id: schema.spaces.id })
    .from(schema.spaces)
    .where(and(eq(schema.spaces.type, "personal"), eq(schema.spaces.ownerUserId, userId)))
    .limit(1);
  if (!space) throw new HttpError(404, "no personal space yet: sign in to Sabbora once");
  return space.id;
}

export async function createBoard(
  db: DbLike,
  actor: Actor,
  title: string,
  folderId?: string,
  opts: { spaceId?: string; folderPath?: string; createMissingFolders?: boolean } = {},
) {
  if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");
  let spaceId: string;
  let targetFolderId: string | null = folderId ?? null;

  if (targetFolderId) {
    const [folder] = await db
      .select({ spaceId: schema.collections.spaceId })
      .from(schema.collections)
      .where(and(eq(schema.collections.id, targetFolderId), isNull(schema.collections.deletedAt)))
      .limit(1);
    if (!folder) throw new HttpError(404, "folder not found");
    spaceId = folder.spaceId;
  } else {
    spaceId = opts.spaceId ?? (await personalSpaceId(db, actor.user.id));
  }

  // a scoped token may not create anything outside its scope: check where we start before any
  // folder is made (ensureFolderPathOp checks each folder it would create, too)
  const scoped = Boolean(
    actor.allowedSpaceIds?.length ||
      actor.allowedCollectionIds?.length ||
      actor.allowedSceneIds?.length,
  );
  if (scoped) {
    if (actor.allowedSceneIds?.length)
      throw new HttpError(403, "this token is limited to existing boards: it can't create boards");
    if (actor.allowedSpaceIds?.length && !actor.allowedSpaceIds.includes(spaceId))
      throw new HttpError(403, "this token is scoped to a different space or folder");
  }

  if (opts.folderPath) {
    if (opts.createMissingFolders !== false) {
      const ensured = await ensureFolderPathOp(db, actor, spaceId, opts.folderPath, targetFolderId);
      targetFolderId = ensured.id;
    } else {
      const found = await findFolderByPath(db, spaceId, opts.folderPath, targetFolderId);
      if (!found) throw new HttpError(404, `folder path "${opts.folderPath}" not found`);
      targetFolderId = found.id;
    }
  }

  if (scoped) {
    const chain = await folderChain(db, targetFolderId);
    if (!isWithinTokenScope(actor, { spaceId, folderChainIds: chain })) {
      throw new HttpError(403, "this token is scoped to a different space or folder");
    }
  }

  const role: Role | null = await folderRoleFor(db, actor.user, spaceId, targetFolderId);
  if (!role || !canEdit(role)) throw new HttpError(403, "you can't create boards there");
  const id = newId("scene");
  await db.insert(schema.scenes).values({
    id,
    spaceId,
    collectionId: targetFolderId,
    title: title.trim().slice(0, 200) || "Untitled board",
    createdBy: actor.user.id,
    updatedBy: actor.user.id,
  });
  await audit(db, {
    actorType: "user",
    actorId: actor.user.id,
    action: "scene.created",
    targetType: "scene",
    targetId: id,
    metadata: { via: "mcp", spaceId, collectionId: targetFolderId },
  });
  const location = await getBoardLocation(db, { spaceId, collectionId: targetFolderId });
  void reindexScene(db, id).catch(() => undefined);
  refreshServerThumbnail(db, id);
  return { id, url: boardLink(getEnv().APP_URL, id), location };
}

/**
 * Store a picture or SVG for a board (same security checks as the editor's upload).
 * Auto-detects MIME from magic bytes, deduplicates identical content hashes, and returns
 * line-specific SVG error messages + helpful warnings.
 */
export async function storeImage(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  bytes: Uint8Array,
  declaredMimeType?: string,
) {
  await openBoard(db, actor, sceneId, "edit");
  if (bytes.byteLength === 0) throw new HttpError(400, "empty image payload");
  if (bytes.byteLength > MAX_FILE_BYTES)
    throw new HttpError(413, "the picture is too large (10 MB at most)");
  const sniffed = sniffImageType(bytes);
  if (!sniffed || !ALLOWED_FILE_TYPES.has(sniffed)) {
    throw new HttpError(415, "unsupported or unrecognized image bytes");
  }
  if (declaredMimeType && declaredMimeType !== sniffed) {
    throw new HttpError(415, `the bytes are ${sniffed}, not ${declaredMimeType}`);
  }
  const warnings: string[] = [];
  if (sniffed === "image/svg+xml") {
    const svgText = new TextDecoder().decode(bytes);
    const problem = svgProblem(svgText);
    if (problem) throw new HttpError(415, `SVG rejected: ${problem}`);
    warnings.push(...svgWarnings(svgText));
  }
  const fileId = createHash("sha1").update(bytes).digest("hex");
  const [existing] = await db
    .select({ id: schema.sceneFiles.id })
    .from(schema.sceneFiles)
    .where(and(eq(schema.sceneFiles.sceneId, sceneId), eq(schema.sceneFiles.id, fileId)))
    .limit(1);
  let deduplicated = false;
  if (existing) {
    deduplicated = true;
  } else {
    const storageKey = keys.sceneFile(sceneId, fileId);
    await putObject(storageKey, bytes, sniffed);
    await db
      .insert(schema.sceneFiles)
      .values({
        sceneId,
        id: fileId,
        mimeType: sniffed,
        size: bytes.byteLength,
        storageKey,
        createdBy: actor.user.id,
      })
      .onConflictDoNothing();
  }
  const rawSize = imageSize(bytes, sniffed) ?? { width: 400, height: 300 };
  return {
    fileId,
    mimeType: sniffed,
    rawSize,
    size: fitWithin(rawSize, 800),
    deduplicated,
    warnings,
  };
}

/** List uploaded images/SVGs on a board and where each is used. */
export async function listImagesOp(db: DbLike, actor: Actor, sceneId: string) {
  const { scene } = await openBoard(db, actor, sceneId);
  const files = await db
    .select()
    .from(schema.sceneFiles)
    .where(eq(schema.sceneFiles.sceneId, sceneId))
    .orderBy(desc(schema.sceneFiles.createdAt));
  const live = liveElements(scene);
  return files.map((f) => {
    const usedBy = live.filter((e) => e.type === "image" && e.fileId === f.id).map((e) => e.id);
    const path = `/api/scenes/${sceneId}/files/${f.id}`;
    return {
      file_id: f.id,
      mime_type: f.mimeType,
      size_bytes: f.size,
      path,
      markdown: `![image](${path})`,
      used_by_element_ids: usedBy,
      created_at: f.createdAt.toISOString(),
    };
  });
}

export async function addNote(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  input: {
    body: string;
    elementIds?: string[];
    color?: string | null;
    labels?: string[];
    dir?: string;
  },
) {
  await openBoard(db, actor, sceneId, "comment");
  const parsed = createNoteSchema.safeParse(input);
  if (!parsed.success)
    throw new HttpError(400, `invalid note: ${parsed.error.issues[0]?.message ?? ""}`);
  const [{ n } = { n: 0 }] = await db
    .select({ n: count() })
    .from(schema.sceneNotes)
    .where(eq(schema.sceneNotes.sceneId, sceneId));
  if (n >= MAX_NOTES_PER_SCENE) throw new HttpError(409, "too many notes on this board");
  const id = newId("note");
  await db.insert(schema.sceneNotes).values({
    id,
    sceneId,
    ...parsed.data,
    createdBy: actor.user.id,
    updatedBy: actor.user.id,
  });
  void reindexScene(db, sceneId).catch(() => undefined);
  return id;
}

/** Create a named checkpoint snapshot of a board (before large AI edits or manually). */
export async function createCheckpointOp(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  label: string,
  source: "manual" | "auto" | "ai" = "ai",
) {
  const { scene } = await openBoard(db, actor, sceneId, "edit");
  const id = newId("version");
  await db.insert(schema.sceneVersions).values({
    id,
    sceneId,
    label: label.trim().slice(0, 200) || "Checkpoint",
    source,
    data: snapshotOf(scene),
    actorId: actor.user.id,
  });
  return { id, scene_id: sceneId, label, source };
}

/** List version checkpoints for a board (newest first). */
export async function listVersionsOp(db: DbLike, actor: Actor, sceneId: string, limit = 30) {
  await openBoard(db, actor, sceneId);
  const rows = await db
    .select({
      id: schema.sceneVersions.id,
      label: schema.sceneVersions.label,
      source: schema.sceneVersions.source,
      actorId: schema.sceneVersions.actorId,
      createdAt: schema.sceneVersions.createdAt,
      elementCount: sql<number>`jsonb_array_length(coalesce(${schema.sceneVersions.data}->'elements', '[]'::jsonb))`,
    })
    .from(schema.sceneVersions)
    .where(eq(schema.sceneVersions.sceneId, sceneId))
    .orderBy(desc(schema.sceneVersions.createdAt))
    .limit(Math.min(limit, 100));
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    source: r.source,
    element_count: Number(r.elementCount ?? 0),
    created_at: r.createdAt.toISOString(),
  }));
}

/** A scene's snapshot for a checkpoint: docs keep their Markdown and properties with it. */
function snapshotOf(scene: {
  kind: string;
  data: SceneData;
  docMd: string | null;
  properties: Record<string, unknown> | null;
}): SceneData {
  if (scene.kind !== "doc") return scene.data;
  return {
    ...scene.data,
    appState: {
      ...(scene.data.appState ?? {}),
      docMd: scene.docMd ?? "",
      properties: scene.properties ?? {},
    },
  };
}

/** Restore a board to a saved checkpoint snapshot (saves a backup checkpoint first). */
export async function restoreVersionOp(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  versionId: string,
) {
  await openBoard(db, actor, sceneId, "edit");
  const [ver] = await db
    .select()
    .from(schema.sceneVersions)
    .where(and(eq(schema.sceneVersions.id, versionId), eq(schema.sceneVersions.sceneId, sceneId)))
    .limit(1);
  if (!ver) throw new HttpError(404, "checkpoint version not found");

  const restored = await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(schema.scenes)
      .where(eq(schema.scenes.id, sceneId))
      .for("update");
    if (!current) throw new HttpError(404, "board not found");
    // Save safety backup of current state before restoring
    await tx.insert(schema.sceneVersions).values({
      id: newId("version"),
      sceneId,
      label: `Before restore to "${ver.label}"`.slice(0, 200),
      source: "auto",
      data: snapshotOf(current),
      actorId: actor.user.id,
    });
    // versions above the current ones, deletions for newer elements: open editors converge
    // on the checkpoint instead of saving their newer copies back over it
    const savedDoc = (ver.data.appState ?? {}) as { docMd?: unknown; properties?: unknown };
    const plan = restorePlan(
      current.data.elements as El[],
      current.data.tombstones ?? [],
      ver.data.elements as El[],
    );
    const [row] = await tx
      .update(schema.scenes)
      .set({
        data: {
          elements: plan.elements as unknown as SceneElement[],
          appState: ver.data.appState ?? current.data.appState,
          tombstones: plan.tombstones,
        },
        // a doc's text lives in doc_md: bring it (and its properties) back too (plan 0004 D2)
        ...(current.kind === "doc" && typeof savedDoc.docMd === "string"
          ? { docMd: savedDoc.docMd }
          : {}),
        ...(current.kind === "doc" && savedDoc.properties && typeof savedDoc.properties === "object"
          ? { properties: savedDoc.properties as Record<string, unknown> }
          : {}),
        version: sql`${schema.scenes.version} + 1`,
        updatedAt: new Date(),
        updatedBy: actor.user.id,
      })
      .where(eq(schema.scenes.id, sceneId))
      .returning({ version: schema.scenes.version });
    return { version: row?.version ?? 0, elements: plan.broadcast };
  });
  await sceneElementsChanged(sceneId, restored.elements);
  void reindexScene(db, sceneId).catch(() => undefined);
  refreshServerThumbnail(db, sceneId);
  return { ok: true, restored_from: versionId, board_version: restored.version };
}

/**
 * the board's last saved picture: the editor's PNG, or the server's SVG schematic (ADR 0053) when
 * the board was last changed without a browser
 */
export async function boardThumbnail(
  db: DbLike,
  actor: Actor,
  sceneId: string,
): Promise<{ bytes: Uint8Array; type: "png" | "svg" } | null> {
  const access = await openBoard(db, actor, sceneId);
  const key = access.scene.thumbnailKey;
  if (!key) return null;
  const obj = await getObject(key);
  if (!obj) return null;
  const bytes = new Uint8Array(await new Response(obj.body).arrayBuffer());
  return { bytes, type: key.endsWith(".svg") ? "svg" : "png" };
}

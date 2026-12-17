// What the MCP tools do to boards (ADR 0034). Every call runs as the token's user, through the
// same access rules as the app: sceneAccess for boards, folder roles for creating.
import "server-only";
import { createHash } from "node:crypto";
import { type DbLike, schema } from "@sabbora/db";
import { canComment, canEdit, newId, type Role, type SceneElement } from "@sabbora/shared";
import { and, count, eq } from "drizzle-orm";
import { folderRoleFor, sceneForUser } from "../access.ts";
import { audit } from "../audit.ts";
import { boardLink } from "../board-links.ts";
import { getEnv } from "../env.ts";
import { HttpError } from "../http.ts";
import { sniffImageType, svgProblem } from "../image-check.ts";
import { sceneElementsChanged } from "../live-events.ts";
import { createNoteSchema, MAX_NOTES_PER_SCENE } from "../notes.ts";
import { ALLOWED_FILE_TYPES, MAX_FILE_BYTES } from "../scene-data.ts";
import { mergeIntoScene } from "../scene-save.ts";
import { getObject, keys, putObject } from "../storage.ts";
import { type El, placeOnTop } from "./elements.ts";
import { fitWithin, imageSize } from "./image-size.ts";

export type Actor = {
  user: { id: string; name: string; email: string; instanceRole: string };
  scope: "read" | "write";
};

export const MAX_ELEMENTS_PER_CALL = 500;

/** the board, if the actor may open it (and change it, when `need` says so) */
export async function openBoard(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  need: "view" | "edit" | "comment" = "view",
) {
  const access = await sceneForUser(db, actor.user, sceneId);
  if (!access) throw new HttpError(404, `board ${sceneId} not found, or you have no access`);
  if (need !== "view" && actor.scope !== "write")
    throw new HttpError(403, "this token is read-only");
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
  return version;
}

/** new elements go on top of everything already there */
export async function addElements(db: DbLike, actor: Actor, sceneId: string, added: El[]) {
  const access = await openBoard(db, actor, sceneId, "edit");
  const placed = placeOnTop(access.scene.data.elements as El[], added);
  await writeElements(db, actor, sceneId, placed);
  return placed;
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

export async function createBoard(db: DbLike, actor: Actor, title: string, folderId?: string) {
  if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");
  let spaceId: string;
  if (folderId) {
    const [folder] = await db
      .select({ spaceId: schema.collections.spaceId })
      .from(schema.collections)
      .where(eq(schema.collections.id, folderId))
      .limit(1);
    if (!folder) throw new HttpError(404, "folder not found");
    spaceId = folder.spaceId;
  } else spaceId = await personalSpaceId(db, actor.user.id);
  const role: Role | null = await folderRoleFor(db, actor.user, spaceId, folderId ?? null);
  if (!role || !canEdit(role)) throw new HttpError(403, "you can't create boards there");
  const id = newId("scene");
  await db.insert(schema.scenes).values({
    id,
    spaceId,
    collectionId: folderId ?? null,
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
    metadata: { via: "mcp" },
  });
  return { id, url: boardLink(getEnv().APP_URL, id) };
}

/** store a picture for the board (same checks as the editor's upload); returns its file id and size */
export async function storeImage(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  bytes: Uint8Array,
  mimeType: string,
) {
  await openBoard(db, actor, sceneId, "edit");
  if (!ALLOWED_FILE_TYPES.has(mimeType)) throw new HttpError(415, `unsupported type ${mimeType}`);
  if (bytes.byteLength > MAX_FILE_BYTES)
    throw new HttpError(413, "the picture is too large (10 MB at most)");
  if (sniffImageType(bytes) !== mimeType)
    throw new HttpError(415, "the bytes are not really " + mimeType);
  if (mimeType === "image/svg+xml") {
    const problem = svgProblem(new TextDecoder().decode(bytes));
    if (problem) throw new HttpError(415, `SVG rejected: ${problem}`);
  }
  const fileId = createHash("sha1").update(bytes).digest("hex");
  const storageKey = keys.sceneFile(sceneId, fileId);
  await putObject(storageKey, bytes, mimeType);
  await db
    .insert(schema.sceneFiles)
    .values({
      sceneId,
      id: fileId,
      mimeType,
      size: bytes.byteLength,
      storageKey,
      createdBy: actor.user.id,
    })
    .onConflictDoNothing();
  const size = imageSize(bytes, mimeType) ?? { width: 400, height: 300 };
  return { fileId, size: fitWithin(size, 800) };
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
  return id;
}

/** the board's last saved picture (made by the editor), as PNG bytes */
export async function boardThumbnail(db: DbLike, actor: Actor, sceneId: string) {
  const access = await openBoard(db, actor, sceneId);
  if (!access.scene.thumbnailKey) return null;
  const obj = await getObject(access.scene.thumbnailKey);
  if (!obj) return null;
  return new Uint8Array(await new Response(obj.body).arrayBuffer());
}

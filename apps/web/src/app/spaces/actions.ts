"use server";
// Dashboard mutations (P1.1). Every action re-checks the caller's role on the space.
import { schema } from "@sabbora/db";
import { folderChain } from "@sabbora/db/access";
import { canEdit, newId } from "@sabbora/shared";
import { and, count, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { collectionInSpace, folderRoleFor, sceneForUser } from "../../lib/access.ts";
import { audit } from "../../lib/audit.ts";
import { getDb } from "../../lib/db.ts";
import { getDocTemplate } from "../../lib/doc-templates.ts";
import { permissionsChanged } from "../../lib/live-events.ts";
import { clientIp } from "../../lib/request-info.ts";
import { requireUser } from "../../lib/session.ts";

const name = z.string().trim().min(1).max(200);
const optionalId = z
  .string()
  .optional()
  .transform((v) => (v ? v : null));

/** Editors of the space, or of the folder through a share on it (or a folder above it). */
async function editorOf(spaceId: string, folderId: string | null = null) {
  const { user } = await requireUser();
  const role = await folderRoleFor(getDb(), user, spaceId, folderId);
  if (!canEdit(role)) notFound();
  return user;
}

const back = (spaceId: string, folderId?: string | null) =>
  `/spaces/${spaceId}${folderId ? `?folder=${folderId}` : ""}`;

export async function createBoard(form: FormData) {
  const { spaceId, folderId } = z
    .object({ spaceId: z.string(), folderId: optionalId })
    .parse(Object.fromEntries(form));
  const user = await editorOf(spaceId, folderId);
  const db = getDb();
  if (folderId && !(await collectionInSpace(db, folderId, spaceId))) notFound();
  const id = newId("scene");
  await db.insert(schema.scenes).values({
    id,
    spaceId,
    collectionId: folderId,
    title: "Untitled board",
    createdBy: user.id,
    updatedBy: user.id,
  });
  await audit(db, {
    actorType: "user",
    actorId: user.id,
    action: "scene.created",
    targetType: "scene",
    targetId: id,
    ip: clientIp(await headers()),
  });
  redirect(`/s/${id}`);
}

export async function createDoc(form: FormData) {
  const { spaceId, folderId, template } = z
    .object({ spaceId: z.string(), folderId: optionalId, template: z.string().optional() })
    .parse(Object.fromEntries(form));
  const user = await editorOf(spaceId, folderId);
  const db = getDb();
  if (folderId && !(await collectionInSpace(db, folderId, spaceId))) notFound();
  const tpl = getDocTemplate(template);
  const id = newId("scene");
  await db.insert(schema.scenes).values({
    id,
    spaceId,
    collectionId: folderId,
    kind: "doc",
    title: tpl.defaultTitle,
    docMd: tpl.body,
    properties: tpl.properties,
    createdBy: user.id,
    updatedBy: user.id,
  });
  await audit(db, {
    actorType: "user",
    actorId: user.id,
    action: "scene.created",
    targetType: "scene",
    targetId: id,
    ip: clientIp(await headers()),
    metadata: { kind: "doc", template: tpl.id },
  });
  redirect(`/d/${id}`);
}

export async function createFolder(form: FormData) {
  const input = z
    .object({ spaceId: z.string(), parentId: optionalId, name })
    .safeParse(Object.fromEntries(form));
  if (!input.success) return;
  const { spaceId, parentId } = input.data;
  const user = await editorOf(spaceId, parentId);
  const db = getDb();
  if (parentId && !(await collectionInSpace(db, parentId, spaceId))) notFound();
  const id = newId("collection");
  await db
    .insert(schema.collections)
    .values({ id, spaceId, parentId, name: input.data.name, createdBy: user.id });
  await audit(db, {
    actorType: "user",
    actorId: user.id,
    action: "collection.created",
    targetType: "collection",
    targetId: id,
  });
  revalidatePath(`/spaces/${spaceId}`);
}

export async function renameBoard(form: FormData) {
  const input = z.object({ sceneId: z.string(), title: name }).safeParse(Object.fromEntries(form));
  if (!input.success) return;
  const { user } = await requireUser();
  const db = getDb();
  const access = await sceneForUser(db, user, input.data.sceneId);
  if (!access || !canEdit(access.role)) notFound();
  await db
    .update(schema.scenes)
    .set({ title: input.data.title, updatedAt: new Date(), updatedBy: user.id })
    .where(eq(schema.scenes.id, access.scene.id));
  revalidatePath(`/spaces/${access.scene.spaceId}`);
  revalidatePath(`/s/${access.scene.id}`);
}

export async function deleteBoard(form: FormData) {
  const { sceneId } = z.object({ sceneId: z.string() }).parse(Object.fromEntries(form));
  const { user } = await requireUser();
  const db = getDb();
  const access = await sceneForUser(db, user, sceneId);
  if (!access || !canEdit(access.role)) notFound();
  await db
    .update(schema.scenes)
    .set({ deletedAt: new Date(), updatedBy: user.id })
    .where(eq(schema.scenes.id, sceneId));
  await audit(db, {
    actorType: "user",
    actorId: user.id,
    action: "scene.deleted",
    targetType: "scene",
    targetId: sceneId,
  });
  redirect(back(access.scene.spaceId, access.scene.collectionId));
}

export async function renameFolder(form: FormData) {
  const input = z
    .object({ spaceId: z.string(), folderId: z.string(), name })
    .safeParse(Object.fromEntries(form));
  if (!input.success) return;
  const user = await editorOf(input.data.spaceId, input.data.folderId);
  const db = getDb();
  const folder = await collectionInSpace(db, input.data.folderId, input.data.spaceId);
  if (!folder) notFound();
  await db
    .update(schema.collections)
    .set({ name: input.data.name })
    .where(eq(schema.collections.id, folder.id));
  await audit(db, {
    actorType: "user",
    actorId: user.id,
    action: "collection.renamed",
    targetType: "collection",
    targetId: folder.id,
  });
  revalidatePath(`/spaces/${input.data.spaceId}`);
}

/** Phase 1: only empty folders can be deleted (no recursive delete / trash yet). */
export async function deleteFolder(form: FormData) {
  const { spaceId, folderId } = z
    .object({ spaceId: z.string(), folderId: z.string() })
    .parse(Object.fromEntries(form));
  const user = await editorOf(spaceId, folderId);
  const db = getDb();
  const folder = await collectionInSpace(db, folderId, spaceId);
  if (!folder) notFound();
  const [[boards], [folders]] = await Promise.all([
    db
      .select({ n: count() })
      .from(schema.scenes)
      .where(and(eq(schema.scenes.collectionId, folderId), isNull(schema.scenes.deletedAt))),
    db
      .select({ n: count() })
      .from(schema.collections)
      .where(and(eq(schema.collections.parentId, folderId), isNull(schema.collections.deletedAt))),
  ]);
  if ((boards?.n ?? 0) + (folders?.n ?? 0) > 0)
    redirect(`${back(spaceId, folderId)}&error=folder_not_empty`);
  await db
    .update(schema.collections)
    .set({ deletedAt: new Date() })
    .where(eq(schema.collections.id, folderId));
  await audit(db, {
    actorType: "user",
    actorId: user.id,
    action: "collection.deleted",
    targetType: "collection",
    targetId: folderId,
  });
  redirect(back(spaceId, folder.parentId));
}

/**
 * Drag and drop on the dashboard: a board or a folder goes into another folder of the same
 * space, or up to the space's top (target null). You need edit rights where it is and where it
 * goes; a folder never goes inside itself. Moving changes inherited access (spec 04 §6.3).
 */
export async function moveItem(input: {
  kind: "scene" | "collection";
  id: string;
  target: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = z
    .object({
      kind: z.enum(["scene", "collection"]),
      id: z.string().min(1).max(64),
      target: z.string().min(1).max(64).nullable(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid move" };
  const { kind, id, target } = parsed.data;
  const { user } = await requireUser();
  const db = getDb();

  let spaceId: string;
  let from: string | null;
  if (kind === "scene") {
    const access = await sceneForUser(db, user, id);
    if (!access || !canEdit(access.role)) return { ok: false, error: "you cannot move this board" };
    spaceId = access.scene.spaceId;
    from = access.scene.collectionId;
  } else {
    const [c] = await db
      .select()
      .from(schema.collections)
      .where(and(eq(schema.collections.id, id), isNull(schema.collections.deletedAt)));
    if (!c || !canEdit(await folderRoleFor(db, user, c.spaceId, c.id)))
      return { ok: false, error: "you cannot move this folder" };
    spaceId = c.spaceId;
    from = c.parentId;
  }
  if (from === target) return { ok: true };
  // the item must be editable where it is now (its parent) and where it goes
  if (!canEdit(await folderRoleFor(db, user, spaceId, from)))
    return { ok: false, error: "you cannot move things out of this folder" };
  if (target) {
    if (!(await collectionInSpace(db, target, spaceId)))
      return { ok: false, error: "no such folder" };
    if (kind === "collection") {
      const chain = await folderChain(db, target);
      if (chain.includes(id)) return { ok: false, error: "a folder cannot go inside itself" };
    }
  }
  if (!canEdit(await folderRoleFor(db, user, spaceId, target)))
    return { ok: false, error: "you cannot add to that folder" };

  if (kind === "scene")
    await db
      .update(schema.scenes)
      .set({ collectionId: target, updatedAt: new Date(), updatedBy: user.id })
      .where(eq(schema.scenes.id, id));
  else
    await db
      .update(schema.collections)
      .set({ parentId: target })
      .where(eq(schema.collections.id, id));
  await audit(db, {
    actorType: "user",
    actorId: user.id,
    action: kind === "scene" ? "scene.moved" : "collection.moved",
    targetType: kind,
    targetId: id,
    metadata: { from, to: target },
  });
  await permissionsChanged({});
  revalidatePath(`/spaces/${spaceId}`);
  return { ok: true };
}

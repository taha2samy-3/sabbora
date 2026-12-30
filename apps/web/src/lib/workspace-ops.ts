// Shared workspace hierarchy operations (spaces, folders, paths, rules, trash, move/rename)
// used by both the dashboard Server Actions and the MCP server so permissions and audit stay identical.
import { type DbLike, schema } from "@sabbora/db";
import { batchSceneAccess, folderChain, groupsOf } from "@sabbora/db/access";
import { canEdit, newId, type Role } from "@sabbora/shared";
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { collectionInSpace, folderRoleFor, sceneForUser } from "./access.ts";
import { audit } from "./audit.ts";
import { boardLink } from "./board-links.ts";
import { getEnv } from "./env.ts";
import { HttpError } from "./http.ts";
import { permissionsChanged } from "./live-events.ts";
import type { Actor } from "./mcp/board-ops.ts";
import {
  chainOf as chainFrom,
  hasTokenScope,
  isBatchMember,
  isWithinTokenScope,
  scopeView,
  splitFolderPath,
  subtreeOf,
  type TokenScopeLimits,
} from "./workspace-path.ts";

export { hasTokenScope, isWithinTokenScope, splitFolderPath, type TokenScopeLimits };

const OUT_OF_SCOPE = "this token is scoped to a different space, folder, or board";

/** Parent pointers of every folder in these spaces, deleted ones included (for trash/restore). */
async function folderParents(db: DbLike, spaceIds: string[]) {
  if (!spaceIds.length) return new Map<string, string | null>();
  const rows = await db
    .select({ id: schema.collections.id, parentId: schema.collections.parentId })
    .from(schema.collections)
    .where(inArray(schema.collections.spaceId, spaceIds));
  return new Map(rows.map((r) => [r.id, r.parentId ?? null] as const));
}

/**
 * 403 unless a scoped token may touch this space/folder/board. `chain` overrides the folder
 * chain (e.g. for a deleted folder, or a folder's place after a move).
 */
export async function assertInScope(
  db: DbLike,
  actor: TokenScopeLimits,
  target: { spaceId: string; folderId?: string | null; sceneId?: string; chain?: string[] },
) {
  if (!hasTokenScope(actor)) return;
  const chain = target.chain ?? (await folderChain(db, target.folderId ?? null));
  if (
    !isWithinTokenScope(actor, {
      spaceId: target.spaceId,
      folderChainIds: chain,
      sceneId: target.sceneId,
    })
  )
    throw new HttpError(403, OUT_OF_SCOPE);
}

/**
 * Of these board ids, the ones a scoped token may see (all of them for an unscoped token).
 * Used to filter search hits, backlinks and the link graph.
 */
export async function scenesInTokenScope(
  db: DbLike,
  actor: TokenScopeLimits,
  sceneIds: string[],
): Promise<Set<string>> {
  if (!hasTokenScope(actor) || !sceneIds.length) return new Set(sceneIds);
  const rows = await db
    .select({
      id: schema.scenes.id,
      spaceId: schema.scenes.spaceId,
      collectionId: schema.scenes.collectionId,
    })
    .from(schema.scenes)
    .where(inArray(schema.scenes.id, [...new Set(sceneIds)]));
  const parents = await folderParents(db, [...new Set(rows.map((r) => r.spaceId))]);
  return new Set(
    rows
      .filter((r) =>
        isWithinTokenScope(actor, {
          spaceId: r.spaceId,
          folderChainIds: chainFrom(parents, r.collectionId),
          sceneId: r.id,
        }),
      )
      .map((r) => r.id),
  );
}

/** Spaces for this actor: all of the user's spaces, or only those a scoped token reaches. */
export async function listSpacesForActor(db: DbLike, actor: Actor): Promise<SpaceSummary[]> {
  const spaces = await listSpacesForUser(db, actor.user);
  if (!hasTokenScope(actor)) return spaces;
  const reach = new Set<string>();
  if (actor.allowedCollectionIds?.length) {
    const rows = await db
      .select({ spaceId: schema.collections.spaceId })
      .from(schema.collections)
      .where(inArray(schema.collections.id, actor.allowedCollectionIds));
    for (const r of rows) reach.add(r.spaceId);
  }
  if (actor.allowedSceneIds?.length) {
    const rows = await db
      .select({ spaceId: schema.scenes.spaceId })
      .from(schema.scenes)
      .where(inArray(schema.scenes.id, actor.allowedSceneIds));
    const scenes = new Set(rows.map((r) => r.spaceId));
    // with both limits a board must satisfy both: keep the intersection
    if (actor.allowedCollectionIds?.length) {
      for (const id of [...reach]) if (!scenes.has(id)) reach.delete(id);
    } else for (const id of scenes) reach.add(id);
  }
  return spaces.filter(
    (s) =>
      (!actor.allowedSpaceIds?.length || actor.allowedSpaceIds.includes(s.id)) &&
      (!(actor.allowedCollectionIds?.length || actor.allowedSceneIds?.length) || reach.has(s.id)),
  );
}

export type SpaceSummary = {
  id: string;
  name: string;
  type: "personal" | "shared";
  role: Role;
};

export type Breadcrumb = { id: string; name: string; kind: "space" | "folder" };

export type FolderLocation = {
  space_id: string;
  space_name: string;
  space_type: "personal" | "shared";
  folder_id: string | null;
  folder_path: string;
  breadcrumbs: Breadcrumb[];
  folder_rules?: string | null;
  style_defaults?: schema.FolderStyleDefaults;
};

/** All spaces this user belongs to (directly or via a group). */
export async function listSpacesForUser(
  db: DbLike,
  user: { id: string; instanceRole: string },
): Promise<SpaceSummary[]> {
  const gIds = await groupsOf(db, user.id);
  const principalCond = gIds.length
    ? or(
        and(
          eq(schema.spaceMembers.principalType, "user"),
          eq(schema.spaceMembers.principalId, user.id),
        ),
        and(
          eq(schema.spaceMembers.principalType, "group"),
          inArray(schema.spaceMembers.principalId, gIds),
        ),
      )
    : and(
        eq(schema.spaceMembers.principalType, "user"),
        eq(schema.spaceMembers.principalId, user.id),
      );
  const rows = await db
    .select({
      id: schema.spaces.id,
      name: schema.spaces.name,
      type: schema.spaces.type,
      role: schema.spaceMembers.role,
    })
    .from(schema.spaceMembers)
    .innerJoin(schema.spaces, eq(schema.spaces.id, schema.spaceMembers.spaceId))
    .where(and(isNull(schema.spaces.deletedAt), principalCond))
    .orderBy(asc(schema.spaces.type), asc(schema.spaces.name));

  const rank: Record<Role, number> = { viewer: 1, commenter: 2, editor: 3, owner: 4 };
  const map = new Map<string, SpaceSummary>();
  for (const r of rows) {
    const prev = map.get(r.id);
    if (!prev || rank[r.role] > rank[prev.role]) {
      map.set(r.id, { id: r.id, name: r.name, type: r.type, role: r.role });
    }
  }
  return [...map.values()];
}

/** Build full folder path lookup map for a space (one SQL query). */
export async function spaceFolderMap(db: DbLike, spaceId: string) {
  const rows = await db
    .select({
      id: schema.collections.id,
      parentId: schema.collections.parentId,
      name: schema.collections.name,
      rulesMd: schema.collections.rulesMd,
      styleDefaults: schema.collections.styleDefaults,
    })
    .from(schema.collections)
    .where(and(eq(schema.collections.spaceId, spaceId), isNull(schema.collections.deletedAt)))
    .orderBy(asc(schema.collections.name));

  const byId = new Map(rows.map((r) => [r.id, r]));
  const pathOf = (id: string | null): string => {
    if (!id) return "";
    const parts: string[] = [];
    const seen = new Set<string>();
    let cur: string | null = id;
    let depth = 0;
    while (cur && depth++ < 50 && !seen.has(cur)) {
      seen.add(cur);
      const f = byId.get(cur);
      if (!f) break;
      parts.unshift(f.name);
      cur = f.parentId;
    }
    return parts.join("/");
  };
  const chainOf = (id: string | null): Breadcrumb[] => {
    const out: Breadcrumb[] = [];
    const seen = new Set<string>();
    let cur: string | null = id;
    let depth = 0;
    while (cur && depth++ < 50 && !seen.has(cur)) {
      seen.add(cur);
      const f = byId.get(cur);
      if (!f) break;
      out.unshift({ id: f.id, name: f.name, kind: "folder" });
      cur = f.parentId;
    }
    return out;
  };
  return { rows, byId, pathOf, chainOf };
}

/** Resolve full location info (space, folder path, breadcrumbs, inherited rules) for a board. */
export async function getBoardLocation(
  db: DbLike,
  scene: { spaceId: string; collectionId: string | null },
): Promise<FolderLocation> {
  const [space] = await db
    .select({ id: schema.spaces.id, name: schema.spaces.name, type: schema.spaces.type })
    .from(schema.spaces)
    .where(eq(schema.spaces.id, scene.spaceId))
    .limit(1);
  const spaceName = space?.type === "personal" ? "Personal space" : (space?.name ?? "Space");
  const base: Breadcrumb = { id: scene.spaceId, name: spaceName, kind: "space" };
  if (!scene.collectionId) {
    return {
      space_id: scene.spaceId,
      space_name: spaceName,
      space_type: space?.type ?? "personal",
      folder_id: null,
      folder_path: "/",
      breadcrumbs: [base],
    };
  }
  const { pathOf, chainOf, byId } = await spaceFolderMap(db, scene.spaceId);
  const trail = chainOf(scene.collectionId);
  const path = pathOf(scene.collectionId);
  // Nearest folder with rulesMd / styleDefaults wins (merged from root → leaf for styleDefaults)
  let folderRules: string | null = null;
  const mergedStyle: schema.FolderStyleDefaults = {};
  for (const crumb of trail) {
    const f = byId.get(crumb.id);
    if (!f) continue;
    if (f.rulesMd?.trim()) folderRules = f.rulesMd;
    Object.assign(mergedStyle, f.styleDefaults);
  }
  return {
    space_id: scene.spaceId,
    space_name: spaceName,
    space_type: space?.type ?? "personal",
    folder_id: scene.collectionId,
    folder_path: path ? `/${path}` : "/",
    breadcrumbs: [base, ...trail],
    ...(folderRules ? { folder_rules: folderRules } : {}),
    ...(Object.keys(mergedStyle).length ? { style_defaults: mergedStyle } : {}),
  };
}

/** Find a folder by path within a space (case-insensitive segment match). */
export async function findFolderByPath(
  db: DbLike,
  spaceId: string,
  folderPath: string,
  startParentId: string | null = null,
): Promise<{ id: string; name: string; path: string } | null> {
  const segments = splitFolderPath(folderPath);
  if (!segments.length) return null;
  const { rows } = await spaceFolderMap(db, spaceId);
  let parentId: string | null = startParentId;
  let last: (typeof rows)[number] | undefined;
  for (const seg of segments) {
    const match = rows.find(
      (r) => (r.parentId ?? null) === parentId && r.name.toLowerCase() === seg.toLowerCase(),
    );
    if (!match) return null;
    parentId = match.id;
    last = match;
  }
  return last ? { id: last.id, name: last.name, path: `/${segments.join("/")}` } : null;
}

/** Create missing folders along a path (`mkdir -p`) inside a space. */
export async function ensureFolderPathOp(
  db: DbLike,
  actor: Actor,
  spaceId: string,
  folderPath: string,
  parentId: string | null = null,
): Promise<{ id: string; path: string; createdIds: string[] }> {
  if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");
  const segments = splitFolderPath(folderPath);
  if (!segments.length) throw new HttpError(400, "folder path cannot be empty");
  const { rows } = await spaceFolderMap(db, spaceId);
  const scoped = hasTokenScope(actor);
  const inScope = (folderId: string | null) =>
    isWithinTokenScope(actor, {
      spaceId,
      folderChainIds: chainFrom(new Map(rows.map((r) => [r.id, r.parentId ?? null])), folderId),
    });
  let currentParent = parentId;
  const createdIds: string[] = [];
  const resolvedNames: string[] = [];

  for (const seg of segments) {
    const existing = rows.find(
      (r) => (r.parentId ?? null) === currentParent && r.name.toLowerCase() === seg.toLowerCase(),
    );
    if (existing) {
      currentParent = existing.id;
      resolvedNames.push(existing.name);
      continue;
    }
    // a scoped token creates nothing outside its scope (checked before the first insert)
    if (scoped && !inScope(currentParent)) throw new HttpError(403, OUT_OF_SCOPE);
    const role = await folderRoleFor(db, actor.user, spaceId, currentParent);
    if (!role || !canEdit(role)) {
      throw new HttpError(403, `you can't create folder "${seg}" there`);
    }
    const id = newId("collection");
    await db.insert(schema.collections).values({
      id,
      spaceId,
      parentId: currentParent,
      name: seg.slice(0, 200),
      createdBy: actor.user.id,
    });
    await audit(db, {
      actorType: "user",
      actorId: actor.user.id,
      action: "collection.created",
      targetType: "collection",
      targetId: id,
      metadata: { via: "mcp", path: resolvedNames.concat(seg).join("/") },
    });
    rows.push({ id, parentId: currentParent, name: seg, rulesMd: null, styleDefaults: {} });
    currentParent = id;
    createdIds.push(id);
    resolvedNames.push(seg);
  }
  if (scoped && !inScope(currentParent)) throw new HttpError(403, OUT_OF_SCOPE);
  return {
    id: currentParent as string,
    path: `/${resolvedNames.join("/")}`,
    createdIds,
  };
}

/** List folders inside a space (optionally under a parent folder) with paths and counts. */
export async function listFoldersForActor(
  db: DbLike,
  actor: Actor,
  opts: { spaceId: string; parentId?: string | null; recursive?: boolean },
) {
  const role = await folderRoleFor(db, actor.user, opts.spaceId, opts.parentId ?? null);
  if (!role) throw new HttpError(404, "space or folder not found, or no access");
  const { rows, pathOf } = await spaceFolderMap(db, opts.spaceId);
  const sceneCountsRows = await db
    .select({ collectionId: schema.scenes.collectionId })
    .from(schema.scenes)
    .where(and(eq(schema.scenes.spaceId, opts.spaceId), isNull(schema.scenes.deletedAt)));
  const boardCounts = new Map<string, number>();
  for (const s of sceneCountsRows) {
    if (s.collectionId) boardCounts.set(s.collectionId, (boardCounts.get(s.collectionId) ?? 0) + 1);
  }
  const childCounts = new Map<string, number>();
  for (const f of rows) {
    if (f.parentId) childCounts.set(f.parentId, (childCounts.get(f.parentId) ?? 0) + 1);
  }

  let wanted = opts.recursive
    ? rows
    : rows.filter((f) => (f.parentId ?? null) === (opts.parentId ?? null));
  if (hasTokenScope(actor)) {
    const scenes = await db
      .select({ id: schema.scenes.id, collectionId: schema.scenes.collectionId })
      .from(schema.scenes)
      .where(and(eq(schema.scenes.spaceId, opts.spaceId), isNull(schema.scenes.deletedAt)));
    const view = scopeView(actor, opts.spaceId, rows);
    const visible = view.visibleFolders(scenes);
    wanted = wanted.filter((f) => visible.has(f.id));
    boardCounts.clear();
    for (const s of scenes)
      if (s.collectionId && view.boardIn(s))
        boardCounts.set(s.collectionId, (boardCounts.get(s.collectionId) ?? 0) + 1);
  }
  return wanted.map((f) => ({
    id: f.id,
    name: f.name,
    parent_id: f.parentId,
    path: `/${pathOf(f.id)}`,
    board_count: boardCounts.get(f.id) ?? 0,
    subfolder_count: childCounts.get(f.id) ?? 0,
    has_rules: Boolean(f.rulesMd?.trim()),
    role,
  }));
}

/** Full tree across spaces (or one space) so an AI understands the whole workspace in 1 call. */
export async function getWorkspaceTreeForActor(
  db: DbLike,
  actor: Actor,
  opts: { spaceId?: string; depth?: number; includeBoards?: boolean } = {},
) {
  const maxDepth = Math.min(Math.max(1, opts.depth ?? 5), 12);
  const includeBoards = opts.includeBoards !== false;
  const appUrl = getEnv().APP_URL;
  const spaces = await listSpacesForActor(db, actor);
  const targetSpaces = opts.spaceId ? spaces.filter((s) => s.id === opts.spaceId) : spaces;
  const scoped = hasTokenScope(actor);

  const out = [];
  for (const s of targetSpaces) {
    const { rows: allFolders } = await spaceFolderMap(db, s.id);
    const allBoards =
      includeBoards || scoped
        ? await db
            .select({
              id: schema.scenes.id,
              title: schema.scenes.title,
              collectionId: schema.scenes.collectionId,
              updatedAt: schema.scenes.updatedAt,
            })
            .from(schema.scenes)
            .where(and(eq(schema.scenes.spaceId, s.id), isNull(schema.scenes.deletedAt)))
            .orderBy(desc(schema.scenes.updatedAt))
        : [];
    let folders = allFolders;
    let boards = allBoards;
    if (scoped) {
      const view = scopeView(actor, s.id, allFolders);
      const visible = view.visibleFolders(allBoards);
      folders = allFolders.filter((f) => visible.has(f.id));
      boards = allBoards.filter((b) => view.boardIn(b));
      const spaceRootIn = isWithinTokenScope(actor, { spaceId: s.id, folderChainIds: [] });
      if (!folders.length && !boards.length && !spaceRootIn) continue;
    }
    if (!includeBoards) boards = [];

    const buildFolderNode = (parentId: string | null, depth: number, prefix: string): unknown[] => {
      if (depth > maxDepth) return [];
      return folders
        .filter((f) => (f.parentId ?? null) === parentId)
        .map((f) => {
          const path = `${prefix}/${f.name}`;
          return {
            id: f.id,
            name: f.name,
            path,
            has_rules: Boolean(f.rulesMd?.trim()),
            folders: buildFolderNode(f.id, depth + 1, path),
            ...(includeBoards
              ? {
                  boards: boards
                    .filter((b) => b.collectionId === f.id)
                    .map((b) => ({
                      id: b.id,
                      title: b.title,
                      url: boardLink(appUrl, b.id),
                      updated_at: b.updatedAt.toISOString(),
                    })),
                }
              : {}),
          };
        });
    };

    out.push({
      id: s.id,
      name: s.type === "personal" ? "Personal space" : s.name,
      type: s.type,
      role: s.role,
      folders: buildFolderNode(null, 1, ""),
      ...(includeBoards
        ? {
            boards: boards
              .filter((b) => !b.collectionId)
              .map((b) => ({
                id: b.id,
                title: b.title,
                url: boardLink(appUrl, b.id),
                updated_at: b.updatedAt.toISOString(),
              })),
          }
        : {}),
    });
  }
  return out;
}

/** List boards with full location metadata (uses constant-query batchSceneAccess). */
export async function listBoardsWithLocation(
  db: DbLike,
  actor: Actor,
  opts: {
    query?: string;
    spaceId?: string;
    folderId?: string;
    path?: string;
    includeSubfolders?: boolean;
    limit?: number;
  } = {},
) {
  const limit = Math.min(Math.max(1, opts.limit ?? 50), 200);
  const appUrl = getEnv().APP_URL;
  let folderIdsFilter: string[] | null = null;
  if (opts.folderId) {
    if (opts.includeSubfolders) {
      const [f] = await db
        .select({ spaceId: schema.collections.spaceId })
        .from(schema.collections)
        .where(eq(schema.collections.id, opts.folderId))
        .limit(1);
      if (f) {
        const { rows } = await spaceFolderMap(db, f.spaceId);
        const set = new Set<string>([opts.folderId]);
        let added = true;
        while (added) {
          added = false;
          for (const r of rows) {
            if (r.parentId && set.has(r.parentId) && !set.has(r.id)) {
              set.add(r.id);
              added = true;
            }
          }
        }
        folderIdsFilter = [...set];
      } else folderIdsFilter = [opts.folderId];
    } else folderIdsFilter = [opts.folderId];
  } else if (opts.path) {
    // a path is relative to a space: the personal one unless space_id says otherwise
    const spaceId = opts.spaceId ?? (await personalSpaceOf(db, actor.user.id));
    const found = await findFolderByPath(db, spaceId, opts.path);
    if (!found) throw new HttpError(404, `folder path "${opts.path}" not found`);
    folderIdsFilter = [found.id];
  }

  const rows = await db
    .select({
      id: schema.scenes.id,
      title: schema.scenes.title,
      spaceId: schema.scenes.spaceId,
      spaceName: schema.spaces.name,
      spaceType: schema.spaces.type,
      collectionId: schema.scenes.collectionId,
      updatedAt: schema.scenes.updatedAt,
    })
    .from(schema.scenes)
    .innerJoin(schema.spaces, eq(schema.spaces.id, schema.scenes.spaceId))
    .where(
      and(
        isNull(schema.scenes.deletedAt),
        opts.query
          ? ilike(schema.scenes.title, `%${opts.query.replace(/[\\%_]/g, "\\$&")}%`)
          : undefined,
        opts.spaceId ? eq(schema.scenes.spaceId, opts.spaceId) : undefined,
        folderIdsFilter ? inArray(schema.scenes.collectionId, folderIdsFilter) : undefined,
      ),
    )
    .orderBy(desc(schema.scenes.updatedAt))
    .limit(limit * 3);

  const access = await batchSceneAccess(
    db,
    actor.user,
    rows.map((r) => r.id),
    getEnv().MAX_LINK_ROLE,
  );
  const spaceMaps = new Map<string, Awaited<ReturnType<typeof spaceFolderMap>>>();
  const accessible = rows.filter((r) => access.has(r.id));
  const uniqueSpaces = [...new Set(accessible.map((r) => r.spaceId))];
  await Promise.all(
    uniqueSpaces.map(async (sid) => spaceMaps.set(sid, await spaceFolderMap(db, sid))),
  );
  const visible = (
    hasTokenScope(actor)
      ? accessible.filter((r) =>
          scopeView(actor, r.spaceId, spaceMaps.get(r.spaceId)?.rows ?? []).boardIn(r),
        )
      : accessible
  ).slice(0, limit);

  return visible.map((r) => {
    const map = spaceMaps.get(r.spaceId);
    const p = r.collectionId && map ? map.pathOf(r.collectionId) : "";
    return {
      id: r.id,
      title: r.title,
      space_id: r.spaceId,
      space: r.spaceType === "personal" ? "Personal space" : r.spaceName,
      space_type: r.spaceType,
      folder_id: r.collectionId,
      folder_path: p ? `/${p}` : "/",
      role: access.get(r.id)?.role,
      updated_at: r.updatedAt.toISOString(),
      url: boardLink(appUrl, r.id),
    };
  });
}

export async function renameBoardOp(db: DbLike, actor: Actor, sceneId: string, title: string) {
  if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");
  const clean = title.trim().slice(0, 200);
  if (!clean) throw new HttpError(400, "title cannot be empty");
  const access = await sceneForUser(db, actor.user, sceneId);
  if (!access || !canEdit(access.role)) throw new HttpError(403, "cannot rename this board");
  await assertInScope(db, actor, {
    spaceId: access.scene.spaceId,
    folderId: access.scene.collectionId,
    sceneId,
  });
  await db
    .update(schema.scenes)
    .set({ title: clean, updatedAt: new Date(), updatedBy: actor.user.id })
    .where(eq(schema.scenes.id, sceneId));
  await audit(db, {
    actorType: "user",
    actorId: actor.user.id,
    action: "scene.renamed",
    targetType: "scene",
    targetId: sceneId,
    metadata: { via: "mcp", title: clean },
  });
  return { id: sceneId, title: clean };
}

export async function renameFolderOp(db: DbLike, actor: Actor, folderId: string, name: string) {
  if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");
  const clean = name.trim().slice(0, 200);
  if (!clean) throw new HttpError(400, "folder name cannot be empty");
  const [folder] = await db
    .select()
    .from(schema.collections)
    .where(and(eq(schema.collections.id, folderId), isNull(schema.collections.deletedAt)))
    .limit(1);
  if (!folder) throw new HttpError(404, "folder not found");
  const role = await folderRoleFor(db, actor.user, folder.spaceId, folder.id);
  if (!role || !canEdit(role)) throw new HttpError(403, "cannot rename this folder");
  await assertInScope(db, actor, { spaceId: folder.spaceId, folderId: folder.id });
  await db
    .update(schema.collections)
    .set({ name: clean })
    .where(eq(schema.collections.id, folder.id));
  await audit(db, {
    actorType: "user",
    actorId: actor.user.id,
    action: "collection.renamed",
    targetType: "collection",
    targetId: folder.id,
    metadata: { via: "mcp", name: clean },
  });
  return { id: folder.id, name: clean };
}

export async function moveItemOp(
  db: DbLike,
  actor: Actor,
  kind: "scene" | "collection",
  id: string,
  targetFolderId: string | null,
) {
  if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");
  let spaceId: string;
  let from: string | null;
  if (kind === "scene") {
    const access = await sceneForUser(db, actor.user, id);
    if (!access || !canEdit(access.role)) throw new HttpError(403, "you cannot move this board");
    spaceId = access.scene.spaceId;
    from = access.scene.collectionId;
  } else {
    const [c] = await db
      .select()
      .from(schema.collections)
      .where(and(eq(schema.collections.id, id), isNull(schema.collections.deletedAt)));
    if (!c || !canEdit(await folderRoleFor(db, actor.user, c.spaceId, c.id)))
      throw new HttpError(403, "you cannot move this folder");
    spaceId = c.spaceId;
    from = c.parentId;
  }
  // a scoped token moves only what it may touch, and only to a place it may touch
  if (kind === "scene") {
    await assertInScope(db, actor, { spaceId, folderId: from, sceneId: id });
    await assertInScope(db, actor, { spaceId, folderId: targetFolderId, sceneId: id });
  } else {
    await assertInScope(db, actor, { spaceId, folderId: id });
    await assertInScope(db, actor, { spaceId, folderId: targetFolderId });
  }
  if (from === targetFolderId) return { ok: true, id, target_folder_id: targetFolderId };
  if (!canEdit(await folderRoleFor(db, actor.user, spaceId, from)))
    throw new HttpError(403, "you cannot move things out of this folder");
  if (targetFolderId) {
    if (!(await collectionInSpace(db, targetFolderId, spaceId)))
      throw new HttpError(404, "target folder not found in same space");
    if (kind === "collection") {
      const chain = await folderChain(db, targetFolderId);
      if (chain.includes(id)) throw new HttpError(400, "a folder cannot go inside itself");
    }
  }
  if (!canEdit(await folderRoleFor(db, actor.user, spaceId, targetFolderId)))
    throw new HttpError(403, "you cannot add to that folder");

  if (kind === "scene") {
    await db
      .update(schema.scenes)
      .set({ collectionId: targetFolderId, updatedAt: new Date(), updatedBy: actor.user.id })
      .where(eq(schema.scenes.id, id));
  } else {
    await db
      .update(schema.collections)
      .set({ parentId: targetFolderId })
      .where(eq(schema.collections.id, id));
  }
  await audit(db, {
    actorType: "user",
    actorId: actor.user.id,
    action: kind === "scene" ? "scene.moved" : "collection.moved",
    targetType: kind,
    targetId: id,
    metadata: { via: "mcp", from, to: targetFolderId },
  });
  await permissionsChanged({});
  return { ok: true, id, target_folder_id: targetFolderId };
}

export async function getFolderContextOp(db: DbLike, actor: Actor, folderId: string) {
  const [f] = await db
    .select()
    .from(schema.collections)
    .where(and(eq(schema.collections.id, folderId), isNull(schema.collections.deletedAt)))
    .limit(1);
  if (!f) throw new HttpError(404, "folder not found");
  const role = await folderRoleFor(db, actor.user, f.spaceId, f.id);
  if (!role) throw new HttpError(404, "folder not found or no access");
  await assertInScope(db, actor, { spaceId: f.spaceId, folderId: f.id });
  const loc = await getBoardLocation(db, { spaceId: f.spaceId, collectionId: f.id });
  return {
    id: f.id,
    name: f.name,
    path: loc.folder_path,
    rules_md: f.rulesMd ?? "",
    style_defaults: f.styleDefaults,
    inherited_rules_md: loc.folder_rules ?? "",
    inherited_style_defaults: loc.style_defaults ?? {},
  };
}

export async function setFolderContextOp(
  db: DbLike,
  actor: Actor,
  folderId: string,
  input: { rulesMd?: string; styleDefaults?: schema.FolderStyleDefaults },
) {
  if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");
  const [f] = await db
    .select()
    .from(schema.collections)
    .where(and(eq(schema.collections.id, folderId), isNull(schema.collections.deletedAt)))
    .limit(1);
  if (!f) throw new HttpError(404, "folder not found");
  const role = await folderRoleFor(db, actor.user, f.spaceId, f.id);
  if (!role || !canEdit(role)) throw new HttpError(403, "cannot edit folder context");
  await assertInScope(db, actor, { spaceId: f.spaceId, folderId: f.id });
  await db
    .update(schema.collections)
    .set({
      ...(input.rulesMd !== undefined ? { rulesMd: input.rulesMd.slice(0, 20_000) } : {}),
      ...(input.styleDefaults !== undefined ? { styleDefaults: input.styleDefaults } : {}),
    })
    .where(eq(schema.collections.id, f.id));
  return getFolderContextOp(db, actor, folderId);
}

/** List deleted boards & folders in spaces the user can edit (Trash / Restore). */
export async function listTrashOp(db: DbLike, actor: Actor, spaceId?: string) {
  const spaces = await listSpacesForActor(db, actor);
  const editableSpaces = spaces
    .filter((s) => canEdit(s.role) && (!spaceId || s.id === spaceId))
    .map((s) => s.id);
  if (!editableSpaces.length) return { boards: [], folders: [] };
  const [boards, folders] = await Promise.all([
    db
      .select({
        id: schema.scenes.id,
        title: schema.scenes.title,
        spaceId: schema.scenes.spaceId,
        collectionId: schema.scenes.collectionId,
        deletedAt: schema.scenes.deletedAt,
      })
      .from(schema.scenes)
      .where(
        and(inArray(schema.scenes.spaceId, editableSpaces), isNotNull(schema.scenes.deletedAt)),
      )
      .orderBy(desc(schema.scenes.deletedAt))
      .limit(100),
    db
      .select({
        id: schema.collections.id,
        name: schema.collections.name,
        spaceId: schema.collections.spaceId,
        parentId: schema.collections.parentId,
        deletedAt: schema.collections.deletedAt,
      })
      .from(schema.collections)
      .where(
        and(
          inArray(schema.collections.spaceId, editableSpaces),
          isNotNull(schema.collections.deletedAt),
        ),
      )
      .orderBy(desc(schema.collections.deletedAt))
      .limit(100),
  ]);
  // a folder deleted with everything inside it is listed once: hide the items of its batch
  const deletedFolderAt = await deletedFoldersIn(db, editableSpaces);
  let shownBoards = boards.filter(
    (b) => !isBatchMember(b.collectionId, b.deletedAt, deletedFolderAt),
  );
  let shownFolders = folders.filter(
    (f) => !isBatchMember(f.parentId, f.deletedAt, deletedFolderAt),
  );
  if (hasTokenScope(actor)) {
    const parents = await folderParents(db, editableSpaces);
    shownBoards = shownBoards.filter((b) =>
      isWithinTokenScope(actor, {
        spaceId: b.spaceId,
        folderChainIds: chainFrom(parents, b.collectionId),
        sceneId: b.id,
      }),
    );
    shownFolders = shownFolders.filter((f) =>
      isWithinTokenScope(actor, { spaceId: f.spaceId, folderChainIds: chainFrom(parents, f.id) }),
    );
  }
  return {
    boards: shownBoards.map((b) => ({
      id: b.id,
      title: b.title,
      space_id: b.spaceId,
      deleted_at: b.deletedAt?.toISOString(),
    })),
    folders: shownFolders.map((f) => ({
      id: f.id,
      name: f.name,
      space_id: f.spaceId,
      deleted_at: f.deletedAt?.toISOString(),
    })),
  };
}

/** deleted folder id → the instant it was deleted, for these spaces */
async function deletedFoldersIn(db: DbLike, spaceIds: string[]) {
  if (!spaceIds.length) return new Map<string, number>();
  const rows = await db
    .select({ id: schema.collections.id, deletedAt: schema.collections.deletedAt })
    .from(schema.collections)
    .where(
      and(inArray(schema.collections.spaceId, spaceIds), isNotNull(schema.collections.deletedAt)),
    )
    .limit(5000);
  return new Map(rows.map((r) => [r.id, (r.deletedAt as Date).getTime()] as const));
}

/**
 * Bring back the deleted folders above `folderId` (just those folders, not what else they held),
 * so a restored item is never left inside a folder nobody can see. A folder purged for good is
 * skipped: the item below it moves up to the space root.
 */
async function restoreAncestors(
  db: DbLike,
  spaceId: string,
  item: { kind: "scene" | "collection"; id: string; parentId: string | null },
) {
  const rows = await db
    .select({
      id: schema.collections.id,
      parentId: schema.collections.parentId,
      deletedAt: schema.collections.deletedAt,
    })
    .from(schema.collections)
    .where(eq(schema.collections.spaceId, spaceId));
  const byId = new Map(rows.map((r) => [r.id, r] as const));
  let childKind = item.kind;
  let childId = item.id;
  let at = item.parentId;
  for (let i = 0; at && i < 50; i++) {
    const folder = byId.get(at);
    if (!folder) {
      // the parent is gone for good: the child moves to the space root
      if (childKind === "scene")
        await db
          .update(schema.scenes)
          .set({ collectionId: null })
          .where(eq(schema.scenes.id, childId));
      else
        await db
          .update(schema.collections)
          .set({ parentId: null })
          .where(eq(schema.collections.id, childId));
      return;
    }
    if (folder.deletedAt)
      await db
        .update(schema.collections)
        .set({ deletedAt: null })
        .where(eq(schema.collections.id, folder.id));
    childKind = "collection";
    childId = folder.id;
    at = folder.parentId ?? null;
  }
}

/**
 * The folders and boards deleted together with this folder (same instant, inside its tree):
 * what restoring or purging the folder acts on.
 */
export async function folderTrashBatch(
  db: DbLike,
  folder: { id: string; spaceId: string; deletedAt: Date },
) {
  const rows = await db
    .select({
      id: schema.collections.id,
      parentId: schema.collections.parentId,
      deletedAt: schema.collections.deletedAt,
    })
    .from(schema.collections)
    .where(eq(schema.collections.spaceId, folder.spaceId));
  const at = folder.deletedAt.getTime();
  const parents = new Map(rows.map((r) => [r.id, r.parentId ?? null] as const));
  const deletedAt = new Map(rows.map((r) => [r.id, r.deletedAt?.getTime() ?? null] as const));
  const folderIds = subtreeOf(parents, folder.id).filter((id) => deletedAt.get(id) === at);
  const scenes = folderIds.length
    ? await db
        .select({ id: schema.scenes.id })
        .from(schema.scenes)
        .where(
          and(
            inArray(schema.scenes.collectionId, folderIds),
            eq(schema.scenes.deletedAt, folder.deletedAt),
          ),
        )
    : [];
  return { folderIds, sceneIds: scenes.map((r) => r.id) };
}

/**
 * Delete a folder with everything inside it: its folders and boards go to Trash at one instant,
 * so Restore brings the whole tree back (plan 0004 B1). Needs edit rights on the folder.
 */
export async function deleteFolderTreeOp(
  db: DbLike,
  actor: Actor,
  spaceId: string,
  folderId: string,
) {
  if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");
  const folder = await collectionInSpace(db, folderId, spaceId);
  if (!folder) throw new HttpError(404, "folder not found");
  const role = await folderRoleFor(db, actor.user, spaceId, folderId);
  if (!canEdit(role)) throw new HttpError(403, "you cannot delete this folder");
  await assertInScope(db, actor, { spaceId, folderId });
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    const live = await tx
      .select({ id: schema.collections.id, parentId: schema.collections.parentId })
      .from(schema.collections)
      .where(and(eq(schema.collections.spaceId, spaceId), isNull(schema.collections.deletedAt)));
    const folderIds = subtreeOf(
      new Map(live.map((r) => [r.id, r.parentId ?? null] as const)),
      folderId,
    );
    const boards = await tx
      .update(schema.scenes)
      .set({ deletedAt: now, updatedAt: now, updatedBy: actor.user.id })
      .where(and(inArray(schema.scenes.collectionId, folderIds), isNull(schema.scenes.deletedAt)))
      .returning({ id: schema.scenes.id });
    await tx
      .update(schema.collections)
      .set({ deletedAt: now })
      .where(and(inArray(schema.collections.id, folderIds), isNull(schema.collections.deletedAt)));
    return { folders: folderIds.length, boards: boards.length };
  });
  await audit(db, {
    actorType: "user",
    actorId: actor.user.id,
    action: "collection.deleted",
    targetType: "collection",
    targetId: folderId,
    metadata: { name: folder.name, ...result },
  });
  return { ok: true as const, ...result, parentId: folder.parentId ?? null };
}

/** Restore a soft-deleted board or folder back to its space. */
export async function restoreItemOp(
  db: DbLike,
  actor: Actor,
  kind: "scene" | "collection",
  id: string,
) {
  if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");
  if (kind === "scene") {
    const [s] = await db
      .select({
        spaceId: schema.scenes.spaceId,
        collectionId: schema.scenes.collectionId,
        deletedAt: schema.scenes.deletedAt,
      })
      .from(schema.scenes)
      .where(eq(schema.scenes.id, id))
      .limit(1);
    if (!s?.deletedAt) throw new HttpError(404, "deleted board not found");
    const role = await folderRoleFor(db, actor.user, s.spaceId, null);
    if (!role || !canEdit(role)) throw new HttpError(403, "cannot restore this board");
    const parents = await folderParents(db, [s.spaceId]);
    await assertInScope(db, actor, {
      spaceId: s.spaceId,
      sceneId: id,
      chain: chainFrom(parents, s.collectionId),
    });
    await db
      .update(schema.scenes)
      .set({ deletedAt: null, updatedAt: new Date(), updatedBy: actor.user.id })
      .where(eq(schema.scenes.id, id));
    await restoreAncestors(db, s.spaceId, {
      kind: "scene",
      id,
      parentId: s.collectionId ?? null,
    });
    await audit(db, {
      actorType: "user",
      actorId: actor.user.id,
      action: "scene.restored",
      targetType: "scene",
      targetId: id,
    });
    return { ok: true, kind, id };
  }
  const [f] = await db
    .select({
      spaceId: schema.collections.spaceId,
      parentId: schema.collections.parentId,
      deletedAt: schema.collections.deletedAt,
    })
    .from(schema.collections)
    .where(eq(schema.collections.id, id))
    .limit(1);
  if (!f?.deletedAt) throw new HttpError(404, "deleted folder not found");
  const role = await folderRoleFor(db, actor.user, f.spaceId, null);
  if (!role || !canEdit(role)) throw new HttpError(403, "cannot restore this folder");
  const parents = await folderParents(db, [f.spaceId]);
  await assertInScope(db, actor, { spaceId: f.spaceId, chain: chainFrom(parents, id) });
  // the whole tree that was deleted with it comes back together
  const batch = await folderTrashBatch(db, { id, spaceId: f.spaceId, deletedAt: f.deletedAt });
  await db.transaction(async (tx) => {
    await tx
      .update(schema.collections)
      .set({ deletedAt: null })
      .where(inArray(schema.collections.id, batch.folderIds));
    if (batch.sceneIds.length)
      await tx
        .update(schema.scenes)
        .set({ deletedAt: null, updatedAt: new Date(), updatedBy: actor.user.id })
        .where(inArray(schema.scenes.id, batch.sceneIds));
  });
  await restoreAncestors(db, f.spaceId, { kind: "collection", id, parentId: f.parentId ?? null });
  await audit(db, {
    actorType: "user",
    actorId: actor.user.id,
    action: "collection.restored",
    targetType: "collection",
    targetId: id,
    metadata: { folders: batch.folderIds.length, boards: batch.sceneIds.length },
  });
  return {
    ok: true,
    kind,
    id,
    restored: { folders: batch.folderIds.length, boards: batch.sceneIds.length },
  };
}

/** The user's personal space id (404 before their first sign-in). */
async function personalSpaceOf(db: DbLike, userId: string) {
  const [space] = await db
    .select({ id: schema.spaces.id })
    .from(schema.spaces)
    .where(and(eq(schema.spaces.type, "personal"), eq(schema.spaces.ownerUserId, userId)))
    .limit(1);
  if (!space) throw new HttpError(404, "no personal space yet: sign in to Sabbora once");
  return space.id;
}

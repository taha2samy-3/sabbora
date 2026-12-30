// Pure folder-path normalization and scoped token matching (no DB / server-only imports).

export type TokenScopeLimits = {
  allowedSpaceIds?: string[] | null;
  allowedCollectionIds?: string[] | null;
  allowedSceneIds?: string[] | null;
};

/** Normalize a folder path like "/Projects/2026/API/" → ["Projects", "2026", "API"]. */
export function splitFolderPath(raw: string): string[] {
  return raw
    .replace(/\\/g, "/")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s && s !== ".");
}

/** Check whether a scoped personal access token is allowed to touch a space/folder/board. */
export function isWithinTokenScope(
  actor: TokenScopeLimits,
  target: { spaceId?: string; folderChainIds?: string[]; sceneId?: string },
): boolean {
  if (actor.allowedSceneIds?.length) {
    if (!target.sceneId || !actor.allowedSceneIds.includes(target.sceneId)) return false;
  }
  if (actor.allowedCollectionIds?.length) {
    const chain = target.folderChainIds ?? [];
    if (!chain.some((id) => actor.allowedCollectionIds?.includes(id))) return false;
  }
  if (actor.allowedSpaceIds?.length) {
    if (!target.spaceId || !actor.allowedSpaceIds.includes(target.spaceId)) return false;
  }
  return true;
}

/** Whether a token carries any space/folder/board limit at all. */
export const hasTokenScope = (a: TokenScopeLimits) =>
  Boolean(a.allowedSpaceIds?.length || a.allowedCollectionIds?.length || a.allowedSceneIds?.length);

/** A folder and its ancestors (nearest first), from a parent map; [] for the space root. */
export function chainOf(parents: ReadonlyMap<string, string | null>, folderId: string | null) {
  const chain: string[] = [];
  let at = folderId;
  while (at && chain.length < 50 && !chain.includes(at)) {
    chain.push(at);
    at = parents.get(at) ?? null;
  }
  return chain;
}

/**
 * What a scoped token may see inside one space: boards in scope, folders in scope, and the
 * ancestors of both (so the path to an allowed folder or board is still navigable).
 */
export function scopeView(
  actor: TokenScopeLimits,
  spaceId: string,
  folders: readonly { id: string; parentId: string | null }[],
) {
  const parents = new Map(folders.map((f) => [f.id, f.parentId ?? null] as const));
  const folderIn = (id: string) =>
    isWithinTokenScope(actor, { spaceId, folderChainIds: chainOf(parents, id) });
  const boardIn = (b: { id: string; collectionId: string | null }) =>
    isWithinTokenScope(actor, {
      spaceId,
      folderChainIds: chainOf(parents, b.collectionId),
      sceneId: b.id,
    });
  /** in-scope folders plus every ancestor of an in-scope folder or board */
  const visibleFolders = (boards: readonly { id: string; collectionId: string | null }[]) => {
    const out = new Set<string>();
    for (const f of folders)
      if (folderIn(f.id)) for (const id of chainOf(parents, f.id)) out.add(id);
    for (const b of boards)
      if (boardIn(b)) for (const id of chainOf(parents, b.collectionId)) out.add(id);
    return out;
  };
  return { parents, folderIn, boardIn, visibleFolders };
}

/** A folder and every folder below it (the folder first), from a parent map; cycle-safe. */
export function subtreeOf(parents: ReadonlyMap<string, string | null>, rootId: string): string[] {
  const children = new Map<string, string[]>();
  for (const [id, parent] of parents) {
    if (!parent) continue;
    const list = children.get(parent) ?? [];
    list.push(id);
    children.set(parent, list);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const stack = [rootId];
  while (stack.length && out.length < 10_000) {
    const id = stack.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    for (const c of children.get(id) ?? []) stack.push(c);
  }
  return out;
}

/**
 * Deleting a folder moves its whole tree to Trash at one instant (a batch). Trash lists only the
 * top of each batch: an item is hidden when its parent folder was deleted at the same instant.
 */
export function isBatchMember(
  parentId: string | null | undefined,
  deletedAt: Date | null | undefined,
  deletedFolders: ReadonlyMap<string, number>,
): boolean {
  if (!parentId || !deletedAt) return false;
  return deletedFolders.get(parentId) === deletedAt.getTime();
}

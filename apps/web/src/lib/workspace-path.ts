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

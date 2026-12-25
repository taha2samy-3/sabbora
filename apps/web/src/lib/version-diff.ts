// Pure element diff summary between a board's current elements and a saved checkpoint.
type ElLike = {
  id?: string;
  version?: number;
  versionNonce?: number;
  isDeleted?: boolean;
};

export type VersionDiffSummary = {
  /** elements present in current board but absent in snapshot (restoring would remove these) */
  addedSince: number;
  /** elements present in snapshot but deleted/absent in current board (restoring would bring back) */
  removedSince: number;
  /** elements present in both with a different version or versionNonce */
  modified: number;
  unchanged: number;
};

export function diffElements(
  current: readonly unknown[],
  snapshot: readonly unknown[],
): VersionDiffSummary {
  const curMap = new Map<string, ElLike>();
  for (const raw of current) {
    const e = raw as ElLike;
    if (e?.id && !e.isDeleted) curMap.set(e.id, e);
  }
  const snapMap = new Map<string, ElLike>();
  for (const raw of snapshot) {
    const e = raw as ElLike;
    if (e?.id && !e.isDeleted) snapMap.set(e.id, e);
  }

  let addedSince = 0;
  let removedSince = 0;
  let modified = 0;
  let unchanged = 0;

  for (const [id, cur] of curMap) {
    const snap = snapMap.get(id);
    if (!snap) {
      addedSince += 1;
    } else if (cur.version !== snap.version || cur.versionNonce !== snap.versionNonce) {
      modified += 1;
    } else {
      unchanged += 1;
    }
  }
  for (const id of snapMap.keys()) {
    if (!curMap.has(id)) removedSince += 1;
  }
  return { addedSince, removedSince, modified, unchanged };
}

// Merging board elements from several editors (spec 04 §7 / P2.1, ADR 0031). Pure, unit tested.
// The rule is Excalidraw's: the higher `version` wins; on a tie the lower `versionNonce` wins,
// so every client and the server pick the same element. Deleted elements leave a small
// tombstone, so a late save from someone who has not seen the delete cannot bring it back.

export type SceneElement = {
  id: string;
  version?: number;
  versionNonce?: number;
  isDeleted?: boolean;
  [k: string]: unknown;
};
export type Tombstone = { id: string; version: number; versionNonce: number; at: number };

const v = (e: { version?: number }) => (typeof e.version === "number" ? e.version : 0);
const n = (e: { versionNonce?: number }) =>
  typeof e.versionNonce === "number" ? e.versionNonce : 0;

/** Does `incoming` replace `current`? */
export function wins(
  incoming: { version?: number; versionNonce?: number },
  current: { version?: number; versionNonce?: number },
) {
  return v(incoming) > v(current) || (v(incoming) === v(current) && n(incoming) < n(current));
}

/** Tombstones are kept this long, then forgotten (a save older than that is not merged in). */
export const TOMBSTONE_TTL_MS = 7 * 24 * 3600 * 1000;

/**
 * Merges what one editor sent into what is stored. `incoming` may hold deleted elements
 * (isDeleted) and need not hold everything: elements it does not mention are kept.
 * Returns the live elements (stored order, new ones appended) and the tombstones.
 */
export function mergeElements(
  stored: readonly SceneElement[],
  tombstones: readonly Tombstone[],
  incoming: readonly SceneElement[],
  now: number,
): { elements: SceneElement[]; tombstones: Tombstone[] } {
  const live = new Map(stored.map((e) => [e.id, e]));
  const dead = new Map(
    tombstones.filter((t) => now - t.at < TOMBSTONE_TTL_MS).map((t) => [t.id, t]),
  );
  const order = stored.map((e) => e.id);
  for (const e of incoming) {
    const current = live.get(e.id) ?? dead.get(e.id);
    if (current && !wins(e, current)) continue;
    if (e.isDeleted) {
      live.delete(e.id);
      dead.set(e.id, { id: e.id, version: v(e), versionNonce: n(e), at: now });
    } else {
      if (!live.has(e.id)) order.push(e.id);
      live.set(e.id, e);
      dead.delete(e.id);
    }
  }
  // the editor's z-order: incoming elements keep their relative order (Excalidraw sends them in it)
  const seen = new Set<string>();
  const elements: SceneElement[] = [];
  for (const id of order) {
    const e = live.get(id);
    if (e && !seen.has(id)) {
      seen.add(id);
      elements.push(e);
    }
  }
  return { elements: reorder(elements, incoming), tombstones: [...dead.values()] };
}

/**
 * If the sender's list covers every live element, its order wins (it is the full scene and
 * may have moved layers). A partial list (a delta save) cannot say where the elements it did
 * not mention sit, so the order then comes from Excalidraw's fractional `index`, which a layer
 * change rewrites on the moved elements. Without an index on every element the stored order
 * stays.
 */
function reorder(elements: SceneElement[], incoming: readonly SceneElement[]): SceneElement[] {
  const pos = new Map<string, number>();
  incoming.forEach((e, i) => {
    if (!e.isDeleted) pos.set(e.id, i);
  });
  if (elements.every((e) => pos.has(e.id)))
    return [...elements].sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
  if (!elements.every((e) => typeof e.index === "string" && e.index)) return elements;
  // fractional-indexing keys are base62 in ASCII order: plain string comparison, not locale
  return elements
    .map((e, i) => ({ e, i, k: e.index as string }))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i))
    .map((x) => x.e);
}

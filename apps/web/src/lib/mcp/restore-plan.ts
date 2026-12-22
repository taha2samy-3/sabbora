// What restoring a checkpoint writes (pure, unit tested). Every restored element and every
// element the checkpoint did not have gets a version above anything an open editor holds, so
// the restore wins the version merge instead of being undone by the next autosave.
import type { Tombstone } from "@sabbora/shared";

type Item = { id: string; version?: number; versionNonce?: number; isDeleted?: boolean };

const nonce = () => Math.floor(Math.random() * 2 ** 31);

export function restorePlan<T extends Item>(
  current: readonly T[],
  tombstones: readonly Tombstone[],
  snapshot: readonly T[],
  now = Date.now(),
) {
  const top = new Map<string, number>();
  const see = (id: string, v: number | undefined) =>
    top.set(id, Math.max(top.get(id) ?? 0, v ?? 1));
  for (const e of current) see(e.id, e.version);
  for (const t of tombstones) see(t.id, t.version);

  const restored = snapshot
    .filter((e) => !e.isDeleted)
    .map((e) => ({
      ...e,
      version: Math.max(e.version ?? 1, top.get(e.id) ?? 0) + 1,
      versionNonce: nonce(),
      updated: now,
    }));
  const keep = new Set(restored.map((e) => e.id));
  const removed = current
    .filter((e) => !e.isDeleted && !keep.has(e.id))
    .map((e) => ({
      ...e,
      isDeleted: true,
      version: (top.get(e.id) ?? 1) + 1,
      versionNonce: nonce(),
      updated: now,
    }));
  const dead = new Map(tombstones.filter((t) => !keep.has(t.id)).map((t) => [t.id, t]));
  for (const e of removed)
    dead.set(e.id, { id: e.id, version: e.version, versionNonce: e.versionNonce, at: now });

  return {
    /** what the scene stores: the checkpoint's live elements, in its order */
    elements: restored,
    tombstones: [...dead.values()],
    /** what open editors receive: restored elements plus deletions of the newer ones */
    broadcast: [...restored, ...removed],
  };
}

import { describe, expect, it } from "vitest";
import { mergeElements, type SceneElement, TOMBSTONE_TTL_MS, wins } from "./scene-merge.ts";

const el = (id: string, version: number, extra: Partial<SceneElement> = {}): SceneElement => ({
  id,
  version,
  versionNonce: 100,
  ...extra,
});
const ids = (r: { elements: SceneElement[] }) => r.elements.map((e) => `${e.id}@${e.version}`);

describe("wins", () => {
  it("higher version wins, then lower nonce", () => {
    expect(wins({ version: 2 }, { version: 1 })).toBe(true);
    expect(wins({ version: 1 }, { version: 2 })).toBe(false);
    expect(wins({ version: 2, versionNonce: 1 }, { version: 2, versionNonce: 5 })).toBe(true);
    expect(wins({ version: 2, versionNonce: 5 }, { version: 2, versionNonce: 5 })).toBe(false);
  });
});

describe("mergeElements", () => {
  const now = 1_000_000;
  it("keeps elements the sender did not mention (someone else's new shape)", () => {
    const r = mergeElements([el("a", 1), el("b", 1)], [], [el("a", 2)], now);
    expect(ids(r)).toEqual(["a@2", "b@1"]);
  });
  it("an older copy never overwrites a newer one", () => {
    const r = mergeElements([el("a", 5)], [], [el("a", 3)], now);
    expect(ids(r)).toEqual(["a@5"]);
  });
  it("adds new elements at the end", () => {
    const r = mergeElements([el("a", 1)], [], [el("a", 1), el("c", 1)], now);
    expect(ids(r)).toEqual(["a@1", "c@1"]);
  });
  it("a delete leaves a tombstone that blocks a stale save", () => {
    const deleted = mergeElements(
      [el("a", 1), el("b", 1)],
      [],
      [el("a", 2, { isDeleted: true })],
      now,
    );
    expect(ids(deleted)).toEqual(["b@1"]);
    expect(deleted.tombstones).toEqual([{ id: "a", version: 2, versionNonce: 100, at: now }]);
    const stale = mergeElements(
      deleted.elements,
      deleted.tombstones,
      [el("a", 1), el("b", 1)],
      now,
    );
    expect(ids(stale)).toEqual(["b@1"]);
  });
  it("undoing a delete (a higher version) brings it back", () => {
    const t = [{ id: "a", version: 2, versionNonce: 100, at: now }];
    const r = mergeElements([], t, [el("a", 3)], now);
    expect(ids(r)).toEqual(["a@3"]);
    expect(r.tombstones).toEqual([]);
  });
  it("old tombstones are forgotten", () => {
    const t = [{ id: "a", version: 9, versionNonce: 1, at: now - TOMBSTONE_TTL_MS - 1 }];
    expect(mergeElements([], t, [], now).tombstones).toEqual([]);
  });
  it("a full scene from the sender sets the layer order", () => {
    const r = mergeElements([el("a", 1), el("b", 1)], [], [el("b", 2), el("a", 2)], now);
    expect(ids(r)).toEqual(["b@2", "a@2"]);
  });
  it("two editors' saves in either order end the same", () => {
    const base = [el("a", 1), el("b", 1)];
    const alice = [el("a", 2, { versionNonce: 7 }), el("b", 1)];
    const bob = [el("a", 2, { versionNonce: 3 }), el("b", 2), el("c", 1)];
    const ab = mergeElements(mergeElements(base, [], alice, now).elements, [], bob, now);
    const ba = mergeElements(mergeElements(base, [], bob, now).elements, [], alice, now);
    expect(new Set(ids(ab))).toEqual(new Set(ids(ba)));
    expect(ab.elements.find((e) => e.id === "a")?.versionNonce).toBe(3);
  });
  it("a partial save reorders by fractional index (bring to front in a delta)", () => {
    const stored = [
      el("a", 1, { index: "a0" }),
      el("b", 1, { index: "a1" }),
      el("c", 1, { index: "a2" }),
    ];
    // "a" brought to front: only "a" changed, with an index above "c"
    const r = mergeElements(stored, [], [el("a", 2, { index: "a3" })], now);
    expect(ids(r)).toEqual(["b@1", "c@1", "a@2"]);
  });
  it("a partial save keeps the stored order when some element has no index", () => {
    const stored = [el("a", 1, { index: "a0" }), el("b", 1)];
    const r = mergeElements(stored, [], [el("a", 2, { index: "a5" })], now);
    expect(ids(r)).toEqual(["a@2", "b@1"]);
  });
  it("index order is ASCII, not locale (uppercase sorts before lowercase)", () => {
    const stored = [el("x", 1, { index: "a0" }), el("y", 1, { index: "Zz" })];
    const r = mergeElements(stored, [], [el("x", 2, { index: "a0" })], now);
    expect(ids(r)).toEqual(["y@1", "x@2"]);
  });
});

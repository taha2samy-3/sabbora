import { describe, expect, it } from "vitest";
import { isBatchMember, subtreeOf } from "./workspace-path.ts";

describe("folder trash batches", () => {
  const parents = new Map<string, string | null>([
    ["A", null],
    ["A1", "A"],
    ["A1x", "A1"],
    ["A2", "A"],
    ["B", null],
  ]);

  it("subtreeOf returns the folder and all folders below it", () => {
    expect(subtreeOf(parents, "A").sort()).toEqual(["A", "A1", "A1x", "A2"]);
    expect(subtreeOf(parents, "A1").sort()).toEqual(["A1", "A1x"]);
    expect(subtreeOf(parents, "B")).toEqual(["B"]);
  });

  it("subtreeOf survives cycles", () => {
    const loop = new Map<string, string | null>([
      ["X", "Y"],
      ["Y", "X"],
    ]);
    expect(subtreeOf(loop, "X").sort()).toEqual(["X", "Y"]);
  });

  it("isBatchMember hides items deleted together with their parent folder", () => {
    const t = new Date("2026-12-30T10:00:00Z");
    const deleted = new Map([["A", t.getTime()]]);
    expect(isBatchMember("A", t, deleted)).toBe(true);
    // deleted on its own, earlier: still listed so it can be restored by itself
    expect(isBatchMember("A", new Date("2026-12-29T10:00:00Z"), deleted)).toBe(false);
    expect(isBatchMember(null, t, deleted)).toBe(false);
    expect(isBatchMember("B", t, deleted)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { chainOf, hasTokenScope, scopeView } from "./workspace-path.ts";

// space S: root ─ A ─ A1
//                └ B
const folders = [
  { id: "A", parentId: null },
  { id: "A1", parentId: "A" },
  { id: "B", parentId: null },
];
const boards = [
  { id: "inA1", collectionId: "A1" },
  { id: "inB", collectionId: "B" },
  { id: "atRoot", collectionId: null },
];

describe("token scope helpers", () => {
  it("chainOf walks up to the root, nearest first, and survives cycles", () => {
    const parents = new Map(folders.map((f) => [f.id, f.parentId] as const));
    expect(chainOf(parents, "A1")).toEqual(["A1", "A"]);
    expect(chainOf(parents, null)).toEqual([]);
    expect(
      chainOf(
        new Map([
          ["x", "y"],
          ["y", "x"],
        ]),
        "x",
      ),
    ).toEqual(["x", "y"]);
  });

  it("hasTokenScope is false for an unrestricted token", () => {
    expect(hasTokenScope({})).toBe(false);
    expect(hasTokenScope({ allowedSceneIds: [] })).toBe(false);
    expect(hasTokenScope({ allowedCollectionIds: ["A"] })).toBe(true);
  });

  it("a folder-scoped token sees that folder, what is inside it, and the path to it", () => {
    const view = scopeView({ allowedCollectionIds: ["A1"] }, "S", folders);
    expect(view.folderIn("A1")).toBe(true);
    expect(view.folderIn("A")).toBe(false);
    expect(view.boardIn(boards[0] as (typeof boards)[number])).toBe(true);
    expect(view.boardIn(boards[1] as (typeof boards)[number])).toBe(false);
    expect([...view.visibleFolders(boards)].sort()).toEqual(["A", "A1"]);
  });

  it("a board-scoped token sees only that board and the folders above it", () => {
    const view = scopeView({ allowedSceneIds: ["inB"] }, "S", folders);
    expect(view.folderIn("B")).toBe(false);
    expect(boards.filter(view.boardIn).map((b) => b.id)).toEqual(["inB"]);
    expect([...view.visibleFolders(boards)]).toEqual(["B"]);
  });

  it("a space-scoped token sees everything in its space and nothing elsewhere", () => {
    expect(scopeView({ allowedSpaceIds: ["S"] }, "S", folders).boardIn(boards[2] as never)).toBe(
      true,
    );
    expect(scopeView({ allowedSpaceIds: ["S"] }, "T", folders).folderIn("A")).toBe(false);
  });
});

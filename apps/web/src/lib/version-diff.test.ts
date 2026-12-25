import { describe, expect, it } from "vitest";
import { diffElements } from "./version-diff.ts";

describe("diffElements", () => {
  it("counts added, removed, modified, and unchanged live elements", () => {
    const current = [
      { id: "a", version: 1, versionNonce: 10 },
      { id: "b", version: 3, versionNonce: 21 },
      { id: "c", version: 1, versionNonce: 30 },
      { id: "gone", version: 2, versionNonce: 40, isDeleted: true },
    ];
    const snapshot = [
      { id: "a", version: 1, versionNonce: 10 },
      { id: "b", version: 2, versionNonce: 20 },
      { id: "d", version: 1, versionNonce: 50 },
      { id: "old_del", version: 1, versionNonce: 60, isDeleted: true },
    ];
    expect(diffElements(current, snapshot)).toEqual({
      addedSince: 1,
      removedSince: 1,
      modified: 1,
      unchanged: 1,
    });
  });
});

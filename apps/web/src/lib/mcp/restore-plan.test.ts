import { describe, expect, it } from "vitest";
import { restorePlan } from "./restore-plan.ts";

describe("restorePlan", () => {
  it("restored elements outrank what editors hold", () => {
    const plan = restorePlan(
      [{ id: "a", version: 10 }],
      [],
      [{ id: "a", version: 3, text: "old" }],
    );
    expect(plan.elements).toHaveLength(1);
    expect(plan.elements[0]).toMatchObject({ id: "a", version: 11, text: "old" });
  });

  it("elements newer than the checkpoint are deleted with a higher version", () => {
    const plan = restorePlan(
      [
        { id: "a", version: 2 },
        { id: "b", version: 5 },
      ],
      [],
      [{ id: "a", version: 2 }],
      1000,
    );
    expect(plan.elements.map((e) => e.id)).toEqual(["a"]);
    expect(plan.broadcast.find((e) => e.id === "b")).toMatchObject({ isDeleted: true, version: 6 });
    expect(plan.tombstones).toEqual([expect.objectContaining({ id: "b", version: 6, at: 1000 })]);
  });

  it("an element deleted since the checkpoint comes back above its tombstone", () => {
    const plan = restorePlan(
      [],
      [{ id: "c", version: 7, versionNonce: 1, at: 0 }],
      [{ id: "c", version: 4 }],
    );
    expect(plan.elements[0]).toMatchObject({ id: "c", version: 8 });
    expect(plan.tombstones).toEqual([]);
  });

  it("deleted entries inside the checkpoint stay deleted", () => {
    const plan = restorePlan([], [], [{ id: "d", version: 2, isDeleted: true }]);
    expect(plan.elements).toEqual([]);
  });
});

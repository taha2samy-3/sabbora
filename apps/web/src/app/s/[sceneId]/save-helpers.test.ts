import { describe, expect, it } from "vitest";
import { appStateSig, orderChanged } from "./save-helpers.ts";

describe("orderChanged", () => {
  it("is false for the same order, new or deleted elements", () => {
    expect(orderChanged(["a", "b", "c"], ["a", "b", "c"])).toBe(false);
    expect(orderChanged(["a", "b"], ["a", "x", "b", "y"])).toBe(false);
    expect(orderChanged(["a", "b", "c"], ["a", "c"])).toBe(false);
  });
  it("is true when known elements moved (bring to front)", () => {
    expect(orderChanged(["a", "b", "c"], ["b", "c", "a"])).toBe(true);
    expect(orderChanged(["a", "b"], ["x", "b", "a"])).toBe(true);
  });
});

describe("appStateSig", () => {
  it("changes with background and grid only", () => {
    const base = { viewBackgroundColor: "#fff", gridSize: 20, gridModeEnabled: false, zoom: 1 };
    expect(appStateSig({ ...base, zoom: 2 })).toBe(appStateSig(base));
    expect(appStateSig({ ...base, viewBackgroundColor: "#000" })).not.toBe(appStateSig(base));
    expect(appStateSig({ ...base, gridModeEnabled: true })).not.toBe(appStateSig(base));
  });
});

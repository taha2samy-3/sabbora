import { describe, expect, it } from "vitest";
import { colorFor, elementsOf, lockOf, pointerOf, socketIdOf, viewportOf } from "./protocol.ts";

describe("elementsOf", () => {
  const ok = { id: "a", type: "rectangle", version: 2, versionNonce: 9 };
  it("accepts Excalidraw elements", () => {
    expect(elementsOf({ elements: [ok] })).toEqual([ok]);
  });
  it.each([
    ["not an object", 5],
    ["no list", { elements: "x" }],
    ["missing id", { elements: [{ ...ok, id: "" }] }],
    ["long id", { elements: [{ ...ok, id: "x".repeat(101) }] }],
    ["no version", { elements: [{ ...ok, version: "2" }] }],
    ["array element", { elements: [[]] }],
  ])("rejects %s", (_n, payload) => expect(elementsOf(payload)).toBeNull());
});

describe("pointerOf / lockOf / socketIdOf", () => {
  it("keeps only finite coordinates and known values", () => {
    expect(pointerOf({ x: 1, y: 2, button: "down", tool: "laser", extra: 1 })).toEqual({
      x: 1,
      y: 2,
      button: "down",
      tool: "laser",
    });
    expect(pointerOf({ x: Number.NaN, y: 2 })).toBeNull();
    expect(pointerOf({ x: 1, y: 2, button: "weird" })?.button).toBe("up");
  });
  it("locks", () => {
    expect(lockOf({ elementId: "abc" })).toBe("abc");
    expect(lockOf({ elementId: null })).toBeNull();
    expect(lockOf({ elementId: 5 })).toBeUndefined();
  });
  it("socket ids", () => {
    expect(socketIdOf("AbC_def-123456789xyz")).toBe("AbC_def-123456789xyz");
    expect(socketIdOf("../../x")).toBeNull();
  });
  it("colors are stable", () => expect(colorFor("usr_1")).toBe(colorFor("usr_1")));
  it("validates follow-me viewport payloads", () => {
    expect(viewportOf({ scrollX: -120, scrollY: 40, zoom: 1.5, width: 1280, height: 720 })).toEqual(
      { scrollX: -120, scrollY: 40, zoom: 1.5, width: 1280, height: 720 },
    );
    expect(viewportOf({ scrollX: 0, scrollY: 0, zoom: 0.01 })).toBeNull();
    expect(viewportOf({ scrollX: 0, scrollY: 0, zoom: 50 })).toBeNull();
    expect(viewportOf({ scrollX: Number.POSITIVE_INFINITY, scrollY: 0, zoom: 1 })).toBeNull();
  });
});

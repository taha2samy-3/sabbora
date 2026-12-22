import { describe, expect, it } from "vitest";
import { orderFrames } from "./slides.ts";

const f = (id: string, x: number, y: number, slide?: number) => ({
  id,
  x,
  y,
  customData: slide === undefined ? undefined : { sabbora: { slide } },
});

describe("orderFrames", () => {
  it("reads unnumbered frames in rows, left to right", () => {
    const out = orderFrames([f("c", 0, 600), f("b", 900, 20), f("a", 0, 0)]);
    expect(out.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
  it("puts numbered frames first, in their order", () => {
    const out = orderFrames([f("a", 0, 0), f("b", 900, 0, 1), f("c", 0, 600, 0)]);
    expect(out.map((x) => x.id)).toEqual(["c", "b", "a"]);
  });
});

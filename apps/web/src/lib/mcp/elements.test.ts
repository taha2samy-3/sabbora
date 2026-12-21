import { describe, expect, it } from "vitest";
import { png } from "../teams-package.ts";
import { bump, image, label, linear, markdownBlock, placeOnTop, shape, text } from "./elements.ts";
import { fitWithin, imageSize } from "./image-size.ts";

describe("MCP elements", () => {
  it("builds complete shapes with labels bound both ways", () => {
    const box = shape("rectangle", 100, 100, 200, 80, { backgroundColor: "#a5d8ff" });
    const t = label(box, "Start");
    expect(box.boundElements).toEqual([{ id: t.id, type: "text" }]);
    expect(t.containerId).toBe(box.id);
    expect(t.x + t.width / 2).toBeCloseTo(200);
    expect(t.y + t.height / 2).toBeCloseTo(140);
    for (const k of [
      "seed",
      "version",
      "versionNonce",
      "groupIds",
      "frameId",
      "roundness",
      "updated",
    ])
      expect(box).toHaveProperty(k);
  });

  it("draws an arrow from edge to edge, bound to both shapes", () => {
    const a = shape("rectangle", 0, 0, 100, 100);
    const b = shape("ellipse", 300, 0, 100, 100);
    const arrow = linear("arrow", { from: a, to: b });
    expect(arrow.x).toBeCloseTo(106);
    expect(arrow.points.at(-1)?.[0]).toBeCloseTo(294 - 106);
    expect(arrow.startBinding?.elementId).toBe(a.id);
    expect(arrow.endBinding?.elementId).toBe(b.id);
    expect(arrow.endArrowhead).toBe("arrow");
    expect(() => linear("line", { points: [[0, 0]] })).toThrow();
  });

  it("puts new elements on top and bumps versions on change", () => {
    const added = placeOnTop(
      [{ index: "a0" }, { index: "a5" }],
      [text("x", 0, 0), text("y", 0, 0)],
    );
    expect(added[0]?.index && added[0].index > "a5").toBe(true);
    expect((added[1]?.index ?? "") > (added[0]?.index ?? "")).toBe(true);
    const e = shape("rectangle", 0, 0, 1, 1);
    const moved = bump(e, { x: 5 });
    expect(moved.version).toBe(2);
    expect(moved.x).toBe(5);
    expect(moved.versionNonce).not.toBe(e.versionNonce);
  });

  it("makes Markdown blocks that the editor renders later", () => {
    const m = markdownBlock("```mermaid\nflowchart LR\nA-->B\n```", 0, 0, { width: 400 });
    expect(m.type).toBe("image");
    expect(m.status).toBe("pending");
    expect(m.customData).toMatchObject({ kind: "rich-block", engine: "markdown", pending: true });
    expect(m.customData.options.width).toBe(400);
    expect(image("f1", 0, 0, 10, 10).fileId).toBe("f1");
  });

  it("reads picture sizes from their headers", () => {
    expect(
      imageSize(
        png(7, () => [0, 0, 0, 255]),
        "image/png",
      ),
    ).toEqual({ width: 7, height: 7 });
    const gif = Buffer.from("474946383961" + "0a00" + "1400", "hex");
    expect(imageSize(gif, "image/gif")).toEqual({ width: 10, height: 20 });
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"></svg>');
    expect(imageSize(svg, "image/svg+xml")).toEqual({ width: 120, height: 60 });
    const svgPt = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="72pt" height="36pt"></svg>',
    );
    expect(imageSize(svgPt, "image/svg+xml")).toEqual({ width: 96, height: 48 });
    const avif = Buffer.alloc(24);
    avif.write("ispe", 4, "ascii");
    avif.writeUInt32BE(640, 12);
    avif.writeUInt32BE(360, 16);
    expect(imageSize(avif, "image/avif")).toEqual({ width: 640, height: 360 });
    expect(imageSize(Buffer.from([1, 2]), "image/jpeg")).toBeNull();
    expect(fitWithin({ width: 2000, height: 1000 }, 800)).toEqual({ width: 800, height: 400 });
  });
});

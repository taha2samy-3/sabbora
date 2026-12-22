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

const props = (x: unknown) => x as Record<string, unknown>;

describe("linear with a route", () => {
  const a = shape("rectangle", 0, 0, 100, 60);
  const b = shape("rectangle", 300, 200, 100, 60);
  const route: [number, number][] = [
    [100, 30],
    [200, 30],
    [200, 230],
    [300, 230],
  ];

  it("keeps the given points between from and to (the route is not replaced)", () => {
    const arrow = linear("arrow", { points: route, from: a, to: b });
    expect(arrow.points).toHaveLength(4);
    expect(arrow.points[2]).toEqual([100, 200]);
    expect(arrow.startBinding?.elementId).toBe(a.id);
    expect(arrow.endBinding?.elementId).toBe(b.id);
    expect(props(arrow).elbowed).toBe(false);
  });

  it("an orthogonal route becomes an elbow arrow with fixed-point bindings", () => {
    const arrow = linear("arrow", { points: route, from: a, to: b, elbowed: true }) as ReturnType<
      typeof linear
    > & { fixedSegments: unknown; startIsSpecial: unknown; endIsSpecial: unknown };
    expect(props(arrow).elbowed).toBe(true);
    expect(arrow.roundness).toBeNull();
    expect(arrow.fixedSegments).toBeNull();
    expect(arrow.startIsSpecial).toBeNull();
    expect(arrow.endIsSpecial).toBeNull();
    expect(arrow.startBinding).toMatchObject({ elementId: a.id, fixedPoint: [1, 0.5] });
    expect(arrow.endBinding).toMatchObject({ elementId: b.id, fixedPoint: [0, 0.5] });
  });

  it("a diagonal route is never marked elbowed", () => {
    const arrow = linear("arrow", {
      points: [
        [100, 30],
        [300, 230],
      ],
      from: a,
      to: b,
      elbowed: true,
    });
    expect(props(arrow).elbowed).toBe(false);
  });

  it("moves an end that sits inside its shape out to the edge", () => {
    const arrow = linear("arrow", {
      points: [
        [50, 30],
        [200, 30],
        [200, 230],
        [300, 230],
      ],
      from: a,
      to: b,
    });
    expect(arrow.x).toBeGreaterThanOrEqual(100);
  });

  it("without points still runs straight edge to edge", () => {
    const arrow = linear("arrow", { from: a, to: b });
    expect(arrow.points).toHaveLength(2);
  });
});

describe("templates", () => {
  it("every template arrow is listed in boundElements of both ends", async () => {
    const { BUILTIN_TEMPLATES } = await import("./templates.ts");
    for (const t of BUILTIN_TEMPLATES) {
      const els = t.build() as unknown as {
        id: string;
        type: string;
        boundElements?: { id: string }[] | null;
        startBinding?: { elementId: string } | null;
        endBinding?: { elementId: string } | null;
      }[];
      const byId = new Map(els.map((e) => [e.id, e]));
      for (const e of els.filter((x) => x.type === "arrow")) {
        for (const end of [e.startBinding, e.endBinding]) {
          if (!end) continue;
          const shapeEl = byId.get(end.elementId);
          expect(
            shapeEl?.boundElements?.some((x) => x.id === e.id),
            `${t.id}: ${e.id}`,
          ).toBe(true);
        }
      }
    }
  });
});

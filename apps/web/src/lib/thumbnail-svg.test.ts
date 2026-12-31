import { describe, expect, it } from "vitest";
import { renderThumbnailSvg, safeColor } from "./thumbnail-svg.ts";

const rect = {
  id: "r",
  type: "rectangle",
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  strokeColor: "#1e1e1e",
  backgroundColor: "#a5d8ff",
};

describe("renderThumbnailSvg", () => {
  it("returns null for an empty or fully deleted board", () => {
    expect(renderThumbnailSvg([])).toBeNull();
    expect(renderThumbnailSvg([{ ...rect, isDeleted: true }])).toBeNull();
  });

  it("draws shapes, arrows with heads, and text, fitted to the content", () => {
    const svg = renderThumbnailSvg([
      rect,
      { id: "e", type: "ellipse", x: 200, y: 0, width: 80, height: 40 },
      { id: "d", type: "diamond", x: 0, y: 100, width: 60, height: 60 },
      {
        id: "a",
        type: "arrow",
        x: 100,
        y: 25,
        points: [
          [0, 0],
          [100, 0],
        ],
        endArrowhead: "arrow",
      },
      {
        id: "t",
        type: "text",
        x: 10,
        y: 10,
        width: 80,
        height: 25,
        text: "Hello\nWorld",
        fontSize: 20,
      },
    ]) as string;
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('<rect x="0" y="0" width="100" height="50"');
    expect(svg).toContain("<ellipse");
    expect(svg).toMatch(/<path d="M30 100L60 130L30 160L0 130Z"/);
    // shaft + head
    expect(svg.match(/<path /g)?.length).toBeGreaterThanOrEqual(3);
    expect(svg).toContain(">Hello</tspan>");
    expect(svg).toContain(">World</tspan>");
    // viewBox covers 0..280 x 0..160 plus padding
    const vb = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
    expect(Number(vb?.[1])).toBeLessThan(0);
    expect(Number(vb?.[3])).toBeGreaterThan(280);
  });

  it("escapes text and refuses hostile colours (no markup injection)", () => {
    const svg = renderThumbnailSvg([
      {
        ...rect,
        strokeColor: '"/><script>alert(1)</script>',
        backgroundColor: "url(javascript:x)",
      },
      {
        id: "t",
        type: "text",
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        text: "<script>alert('x')</script> & \"q\"",
      },
    ]) as string;
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("javascript:");
    expect(svg).toContain("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt; &amp; &quot;q&quot;");
  });

  it("keeps plain colours only", () => {
    expect(safeColor("#AbC123", "x")).toBe("#AbC123");
    expect(safeColor("transparent", "x")).toBe("transparent");
    expect(safeColor("rgba(1, 2, 3, 0.5)", "x")).toBe("rgba(1, 2, 3, 0.5)");
    expect(safeColor("red;stroke:url(#a)", "x")).toBe("x");
    expect(safeColor(42, "x")).toBe("x");
  });

  it("closes a line drawn back to its start and fills it", () => {
    const svg = renderThumbnailSvg([
      {
        id: "l",
        type: "line",
        x: 0,
        y: 0,
        points: [
          [0, 0],
          [50, 0],
          [50, 50],
          [0, 0],
        ],
        backgroundColor: "#ffc9c9",
      },
    ]) as string;
    expect(svg).toMatch(/Z" stroke="#1e1e1e" fill="#ffc9c9"/);
  });
});

describe("arrowheads", () => {
  const arrow = {
    id: "a",
    type: "arrow",
    x: 0,
    y: 0,
    points: [
      [0, 0],
      [100, 0],
    ],
  };
  it("draws a default head when the field is missing, none when null", () => {
    expect(renderThumbnailSvg([arrow])?.match(/<path /g)?.length).toBe(2);
    expect(renderThumbnailSvg([{ ...arrow, endArrowhead: null }])?.match(/<path /g)?.length).toBe(
      1,
    );
  });
  it("fills triangle heads and leaves arrow heads open", () => {
    expect(renderThumbnailSvg([{ ...arrow, endArrowhead: "triangle" }])).toMatch(
      /Z" fill="#1e1e1e"/,
    );
    expect(renderThumbnailSvg([{ ...arrow, endArrowhead: "arrow" }])).not.toMatch(
      /Z" fill="#1e1e1e"/,
    );
  });
});

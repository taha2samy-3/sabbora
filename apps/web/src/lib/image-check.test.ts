import { describe, expect, it } from "vitest";
import { sniffImageType, svgProblem, svgWarnings } from "./image-check.ts";

const bytes = (...xs: (number | string)[]) =>
  new Uint8Array(
    xs.flatMap((x) => (typeof x === "string" ? [...x].map((c) => c.charCodeAt(0)) : [x])),
  );
const text = (s: string) => new TextEncoder().encode(s);

describe("sniffImageType", () => {
  it("recognizes raster formats by magic bytes", () => {
    expect(sniffImageType(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe("image/png");
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffImageType(bytes("GIF89a"))).toBe("image/gif");
    expect(sniffImageType(bytes("RIFF", 0, 0, 0, 0, "WEBP"))).toBe("image/webp");
    expect(sniffImageType(bytes(0, 0, 0, 0x1c, "ftypavif"))).toBe("image/avif");
  });
  it("recognizes SVG with or without prolog", () => {
    expect(sniffImageType(text('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe("image/svg+xml");
    expect(sniffImageType(text('﻿<?xml version="1.0"?>\n<!-- Figma -->\n<svg width="1">'))).toBe(
      "image/svg+xml",
    );
  });
  it("rejects anything else (HTML disguised as an image)", () => {
    expect(sniffImageType(text("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffImageType(text("not an image"))).toBeNull();
  });
});

describe("svgProblem", () => {
  it("accepts typical design-tool SVGs", () => {
    const figma = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">
      <defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/></linearGradient></defs>
      <rect fill="url(#g)" width="10" height="10"/><use xlink:href="#g"/>
      <image href="data:image/png;base64,iVBORw0KGgo="/></svg>`;
    expect(svgProblem(figma)).toBeNull();
  });
  it.each([
    ["<svg><script>alert(1)</script></svg>", "scripts"],
    ['<svg onload="alert(1)"/>', "event handler"],
    ['<svg><a href="javascript:alert(1)"><text>x</text></a></svg>', "javascript"],
    ["<svg><foreignObject><div/></foreignObject></svg>", "foreignObject"],
    ['<svg><image href="https://tracker.example/p.png"/></svg>', "external"],
    ["<svg><style>@import url(https://x.example/a.css)</style></svg>", "@import"],
    ['<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg>&x;</svg>', "entities"],
  ])("rejects %s", (svg, why) => {
    expect(svgProblem(svg)).toContain(why);
  });

  it("includes line numbers in SVG errors and warns on non-embedded text / missing viewBox", () => {
    expect(svgProblem('<svg>\n  <g onclick="x()"/>\n</svg>')).toMatch(/line 2/);
    expect(svgWarnings('<svg width="100" height="50"><text>Hi</text></svg>')).toHaveLength(2);
  });
});

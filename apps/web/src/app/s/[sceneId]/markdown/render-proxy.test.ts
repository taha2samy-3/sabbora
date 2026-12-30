import { describe, expect, it } from "vitest";
import {
  BLOCK_SVG_MARK,
  computeProxySize,
  LruByteCache,
  MAX_PROXY_AREA,
  MAX_PROXY_EDGE,
  persistableFile,
  shouldUseBitmapProxy,
  stampBlockSvg,
} from "./render-proxy.ts";

describe("render-proxy", () => {
  it("keeps SVGs vector unless they are really heavy (size alone is not a reason)", () => {
    expect(shouldUseBitmapProxy(12_000, 500, 400)).toBe(false);
    // Regression: Arabic/Latin embedded fonts make small cards ~150-300 KB — must stay SVG
    expect(shouldUseBitmapProxy(250_000, 640, 320)).toBe(false);
    // Regression (plan 0004 A1): long or wide blocks stayed blurry as a capped PNG
    expect(shouldUseBitmapProxy(20_000, 1200, 1400)).toBe(false);
    expect(shouldUseBitmapProxy(5_000, 760, 3000)).toBe(false);
    expect(shouldUseBitmapProxy(1_200_000, 500, 400)).toBe(true);
  });

  it("rasterizes proxies sharp: at least 2x, 2x DPR up to 4x, within the budgets", () => {
    expect(computeProxySize(600, 800, 1)).toEqual({ width: 1200, height: 1600 });
    expect(computeProxySize(600, 800, 2)).toEqual({ width: 2400, height: 3200 });
    // the BUG-10 shape (1734 x 3132) is no longer squeezed to 2048 px
    const huge = computeProxySize(1734, 3132, 2);
    expect(huge.width).toBeGreaterThan(1734);
    expect(huge.width).toBeLessThanOrEqual(MAX_PROXY_EDGE);
    expect(huge.height).toBeLessThanOrEqual(MAX_PROXY_EDGE);
    expect(huge.width * huge.height).toBeLessThanOrEqual(MAX_PROXY_AREA);
    expect(huge.width / huge.height).toBeCloseTo(1734 / 3132, 2);
  });

  it("stamps block SVGs once so sharp re-renders get a new content-hash id", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><g/></svg>\n';
    const stamped = stampBlockSvg(svg);
    expect(stamped).toBe(`<svg xmlns="http://www.w3.org/2000/svg"><g/>${BLOCK_SVG_MARK}</svg>`);
    expect(stampBlockSvg(stamped)).toBe(stamped);
  });

  it("uploads plain files as they are", () => {
    const png = { dataURL: "data:image/png;base64,AA", mimeType: "image/png" };
    expect(persistableFile("not-a-proxy", png)).toBe(png);
  });

  it("evicts least recently used entries when maxBytes is exceeded", () => {
    const cache = new LruByteCache<string>(100);
    cache.set("a", "1", 40);
    cache.set("b", "2", 40);
    expect(cache.get("a")).toBe("1"); // touch a so b becomes oldest
    cache.set("c", "3", 40);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe("1");
    expect(cache.get("c")).toBe("3");
    expect(cache.bytes).toBe(80);
  });
});

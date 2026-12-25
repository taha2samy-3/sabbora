import { describe, expect, it } from "vitest";
import {
  computeProxySize,
  LruByteCache,
  MAX_PROXY_AREA,
  MAX_PROXY_EDGE,
  shouldUseBitmapProxy,
} from "./render-proxy.ts";

describe("render-proxy", () => {
  it("keeps normal font-embedded SVGs vector and proxies only oversized blocks", () => {
    expect(shouldUseBitmapProxy(12_000, 500, 400)).toBe(false);
    // Regression: Arabic/Latin embedded fonts make small cards ~150-300 KB — must stay SVG
    expect(shouldUseBitmapProxy(250_000, 640, 320)).toBe(false);
    expect(shouldUseBitmapProxy(1_200_000, 500, 400)).toBe(true);
    expect(shouldUseBitmapProxy(20_000, 1200, 1400)).toBe(true);
    expect(shouldUseBitmapProxy(5_000, 2400, 300)).toBe(true);
  });

  it("caps raster proxy dimensions within edge and pixel area budgets", () => {
    const normal = computeProxySize(600, 800, 2);
    expect(normal).toEqual({ width: 1200, height: 1600 });

    // BUG-10 regression shape: 1734 x 3132
    const huge = computeProxySize(1734, 3132, 2);
    expect(huge.width).toBeLessThanOrEqual(MAX_PROXY_EDGE);
    expect(huge.height).toBeLessThanOrEqual(MAX_PROXY_EDGE);
    expect(huge.width * huge.height).toBeLessThanOrEqual(MAX_PROXY_AREA);
    expect(huge.width / huge.height).toBeCloseTo(1734 / 3132, 2);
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

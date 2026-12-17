import { describe, expect, it } from "vitest";
import { ipAllowed, safeReturnTo } from "./request-info.ts";

describe("ipAllowed", () => {
  it("allows everything when no CIDRs are configured", () => {
    expect(ipAllowed("1.2.3.4", [])).toBe(true);
  });
  it("matches IPv4 and IPv4-mapped IPv6", () => {
    expect(ipAllowed("10.1.2.3", ["10.0.0.0/8"])).toBe(true);
    expect(ipAllowed("::ffff:10.1.2.3", ["10.0.0.0/8"])).toBe(true);
    expect(ipAllowed("11.1.2.3", ["10.0.0.0/8"])).toBe(false);
  });
  it("rejects unknown or invalid IPs when a list is set", () => {
    expect(ipAllowed(null, ["10.0.0.0/8"])).toBe(false);
    expect(ipAllowed("nope", ["10.0.0.0/8"])).toBe(false);
  });
});

describe("safeReturnTo", () => {
  it("keeps same-origin paths", () => {
    expect(safeReturnTo("/s/abc?x=1")).toBe("/s/abc?x=1");
  });
  it("rejects open redirects", () => {
    for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "", null]) {
      expect(safeReturnTo(bad)).toBe("/");
    }
  });
});

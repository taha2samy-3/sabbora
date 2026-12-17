import { describe, expect, it } from "vitest";
import { buildManifest, frameHeaders, tabTarget } from "./teams.ts";

describe("Teams", () => {
  it("lets nobody frame the app unless Teams is on", () => {
    expect(frameHeaders(false)).toEqual({
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
    });
    const on = frameHeaders(true);
    expect(on["X-Frame-Options"]).toBeUndefined();
    expect(on["Content-Security-Policy"]).toMatch(
      /^frame-ancestors 'self' https:\/\/teams\.microsoft\.com /,
    );
  });

  it("builds a manifest with the personal app and the configurable tab", () => {
    const m = buildManifest({
      appId: "8f2c1a8e-4a43-4c4e-9b8e-2f0b7d1c3e55",
      appUrl: "https://board.example.com/",
      version: "1.2.3",
    });
    expect(m.id).toBe("8f2c1a8e-4a43-4c4e-9b8e-2f0b7d1c3e55");
    expect(m.staticTabs[0]?.contentUrl).toBe("https://board.example.com/teams/tab");
    expect(m.configurableTabs[0]?.configurationUrl).toBe("https://board.example.com/teams/config");
    expect(m.configurableTabs[0]?.context).toContain("meetingStage");
    expect(m.validDomains).toEqual(["board.example.com"]);
    expect(m.name.short.length).toBeLessThanOrEqual(30);
    expect(m.description.short.length).toBeLessThanOrEqual(80);
  });

  it("refuses plain http: Teams only loads https tabs", () => {
    expect(() =>
      buildManifest({ appId: "x", appUrl: "http://sabbora.localhost", version: "1.0.0" }),
    ).toThrow(/https/);
  });

  it("opens the tab's board, or the boards list", () => {
    expect(tabTarget("scn_1")).toBe("/s/scn_1");
    expect(tabTarget(null)).toBe("/");
    expect(tabTarget("../x")).toBe("/");
  });
});

import { describe, expect, it } from "vitest";
import { canPublishEmbed, embedExpiry, embedFrameAncestors } from "./embeds.ts";

const DAY = 86_400_000;

describe("embedExpiry", () => {
  it("defaults to 30 days and never passes the share-link cap", () => {
    expect(embedExpiry(undefined, 90, 0).getTime()).toBe(30 * DAY);
    expect(embedExpiry(null, 90, 0).getTime()).toBe(30 * DAY);
    expect(embedExpiry(365, 30, 0).getTime()).toBe(30 * DAY);
    expect(embedExpiry(7, 30, 0).getTime()).toBe(7 * DAY);
  });
  it("never makes a link that does not expire", () => {
    expect(embedExpiry(0, 30, 0).getTime()).toBe(30 * DAY);
    expect(embedExpiry(Number.NaN, 30, 0).getTime()).toBe(30 * DAY);
  });
});

describe("embedFrameAncestors", () => {
  it("is this app only when unset", () => {
    expect(embedFrameAncestors(undefined)).toBe("frame-ancestors 'self'");
    expect(embedFrameAncestors("")).toBe("frame-ancestors 'self'");
  });
  it("keeps plain origins and drops wildcards and tricks", () => {
    expect(
      embedFrameAncestors(
        "https://wiki.corp.example, https://*.corp.example * data: 'unsafe-inline'",
      ),
    ).toBe("frame-ancestors 'self' https://wiki.corp.example https://*.corp.example");
    expect(embedFrameAncestors("https://a.example/path; script-src *")).toBe(
      "frame-ancestors 'self'",
    );
  });
});

describe("canPublishEmbed", () => {
  it("is owners only", () => {
    expect(canPublishEmbed("owner")).toBe(true);
    expect(canPublishEmbed("editor")).toBe(false);
    expect(canPublishEmbed(null)).toBe(false);
  });
});

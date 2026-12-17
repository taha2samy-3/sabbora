import { describe, expect, it } from "vitest";
import { instanceRoleFor, isAllowed, profileFromClaims, readGroups } from "./claims.ts";

describe("readGroups", () => {
  it("normalizes Keycloak full paths, dedupes and sorts", () => {
    expect(readGroups({ groups: ["/eng", "design-team", "eng"] }, "groups")).toEqual([
      "design-team",
      "eng",
    ]);
  });
  it("supports a custom claim and space-separated strings", () => {
    expect(readGroups({ roles: "a b" }, "roles")).toEqual(["a", "b"]);
  });
  it("ignores missing or malformed claims", () => {
    expect(readGroups({}, "groups")).toEqual([]);
    expect(readGroups({ groups: [1, null, "x"] }, "groups")).toEqual(["x"]);
  });
});

describe("profileFromClaims", () => {
  it("uses standard claims", () => {
    const p = profileFromClaims(
      { sub: "abc", email: "a@x.io", name: "Alice A", picture: "https://x/p.png", groups: ["/g"] },
      "groups",
    );
    expect(p).toEqual({
      subject: "abc",
      email: "a@x.io",
      name: "Alice A",
      avatarUrl: "https://x/p.png",
      groups: ["g"],
    });
  });
  it("falls back for name and email", () => {
    const p = profileFromClaims(
      { sub: "abc", given_name: "Omar", family_name: "H", preferred_username: "omar" },
      "groups",
    );
    expect(p.name).toBe("Omar H");
    expect(p.email).toBe("omar");
  });
  it("requires sub", () => {
    expect(() => profileFromClaims({ email: "a@x.io" }, "groups")).toThrow();
  });
});

describe("access rules", () => {
  it("empty allowlist allows everyone", () => {
    expect(isAllowed([], [])).toBe(true);
  });
  it("allowlist requires one matching group", () => {
    expect(isAllowed(["eng"], ["eng", "ops"])).toBe(true);
    expect(isAllowed(["sales"], ["eng"])).toBe(false);
  });
  it("admin groups grant admin", () => {
    expect(instanceRoleFor(["app-admins"], ["app-admins"])).toBe("admin");
    expect(instanceRoleFor(["eng"], ["app-admins"])).toBe("member");
  });
});

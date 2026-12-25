import { describe, expect, it } from "vitest";
import { matchesPropertyFilters, parseSearchOperators } from "./search-operators.ts";

describe("search operators", () => {
  it("extracts tag, status, and kind while preserving free text", () => {
    const parsed = parseSearchOperators("keycloak tag:#ADR status:draft kind:doc envoy");
    expect(parsed).toEqual({
      text: "keycloak envoy",
      tag: "adr",
      status: "draft",
      sceneKind: "doc",
    });
  });

  it("matches scene properties and kind", () => {
    const parsed = parseSearchOperators("tag:auth status:accepted kind:doc");
    expect(matchesPropertyFilters({ status: "accepted", tags: ["auth/bff"] }, "doc", parsed)).toBe(
      true,
    );
    expect(matchesPropertyFilters({ status: "draft", tags: ["auth/bff"] }, "doc", parsed)).toBe(
      false,
    );
    expect(
      matchesPropertyFilters({ status: "accepted", tags: ["auth/bff"] }, "board", parsed),
    ).toBe(false);
  });
});

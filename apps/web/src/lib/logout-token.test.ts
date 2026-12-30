import { describe, expect, it } from "vitest";
import { logoutClaimsError } from "./logout-token.ts";

const expectOpts = { issuer: "https://idp/realms/x", clientId: "sabbora", nowS: 1_000_000 };
const good = {
  iss: "https://idp/realms/x",
  aud: "sabbora",
  sub: "u1",
  iat: 1_000_000,
  jti: "j1",
  events: { "http://schemas.openid.net/event/backchannel-logout": {} },
};

describe("logoutClaimsError", () => {
  it("accepts a fresh token for us", () => {
    expect(logoutClaimsError(good, expectOpts)).toBeNull();
    expect(logoutClaimsError({ ...good, aud: ["other", "sabbora"] }, expectOpts)).toBeNull();
  });
  it("refuses a token issued for another client of the realm", () => {
    expect(logoutClaimsError({ ...good, aud: "other-app" }, expectOpts)).toBe("wrong audience");
    expect(logoutClaimsError({ ...good, aud: undefined }, expectOpts)).toBe("wrong audience");
  });
  it("refuses old, replay-prone or malformed tokens", () => {
    expect(logoutClaimsError({ ...good, iat: 1_000_000 - 3600 }, expectOpts)).toBe("too old");
    expect(logoutClaimsError({ ...good, iat: undefined }, expectOpts)).toBe("too old");
    expect(logoutClaimsError({ ...good, exp: 999_000 }, expectOpts)).toBe("expired");
    expect(logoutClaimsError({ ...good, jti: undefined }, expectOpts)).toBe("missing jti");
    expect(logoutClaimsError({ ...good, nonce: "n" }, expectOpts)).toBe("nonce not allowed");
    expect(logoutClaimsError({ ...good, events: {} }, expectOpts)).toBe("not a logout event");
    expect(logoutClaimsError({ ...good, iss: "evil" }, expectOpts)).toBe("wrong issuer");
  });
});

import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "./crypto.ts";

const key = randomBytes(32).toString("base64");

describe("encrypt/decrypt", () => {
  it("round-trips", () => {
    const enc = encrypt("refresh-token-ü", key);
    expect(enc.startsWith("v1.")).toBe(true);
    expect(decrypt(enc, key)).toBe("refresh-token-ü");
  });
  it("uses a fresh IV each time", () => {
    expect(encrypt("x", key)).not.toBe(encrypt("x", key));
  });
  it("detects tampering and wrong keys", () => {
    const enc = encrypt("secret", key);
    const parts = enc.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decrypt(parts.join("."), key)).toThrow();
    expect(() => decrypt(enc, randomBytes(32).toString("base64"))).toThrow();
  });
});

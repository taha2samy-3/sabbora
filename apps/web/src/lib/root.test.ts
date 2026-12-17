import { Secret, TOTP } from "otpauth";
import { describe, expect, it } from "vitest";
import { checkTotp, newTotpSecret, validatePassword } from "./root.ts";

const codeFor = (secret: string, offsetSteps = 0) =>
  new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30 }).generate({
    timestamp: Date.now() + offsetSteps * 30_000,
  });

describe("validatePassword", () => {
  it("enforces a minimum length", () => {
    expect(validatePassword("short")).not.toBeNull();
    expect(validatePassword("a-long-enough-passphrase")).toBeNull();
  });
});

describe("checkTotp", () => {
  const secret = newTotpSecret();
  it("accepts the current code and returns its counter", () => {
    expect(checkTotp("r@x.io", secret, codeFor(secret), null)).toBeTypeOf("number");
  });
  it("rejects replay of the same time-step", () => {
    const counter = checkTotp("r@x.io", secret, codeFor(secret), null);
    expect(counter).not.toBeNull();
    expect(checkTotp("r@x.io", secret, codeFor(secret), counter)).toBeNull();
  });
  it("rejects malformed and far-off codes", () => {
    expect(checkTotp("r@x.io", secret, "12ab56", null)).toBeNull();
    expect(checkTotp("r@x.io", secret, codeFor(secret, 10), null)).toBeNull();
  });
});

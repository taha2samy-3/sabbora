import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildDiagramPrComment,
  injectSabboraFrontmatter,
  MANAGED_END,
  MANAGED_START,
  replaceManagedBlock,
  verifyGithubSignature,
} from "./git-sync.ts";

describe("living git sync helpers", () => {
  it("verifies GitHub HMAC SHA-256 signatures safely", () => {
    const body = JSON.stringify({ ref: "refs/heads/main" });
    const secret = "top-secret-hook";
    const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect(verifyGithubSignature(body, sig, secret)).toBe(true);
    expect(verifyGithubSignature(body, `${sig}0`, secret)).toBe(false);
    expect(verifyGithubSignature(body, "sha256=deadbeef", secret)).toBe(false);
    expect(verifyGithubSignature(body, null, secret)).toBe(false);
  });

  it("injects sabbora_id frontmatter and replaces managed blocks cleanly", () => {
    const withFm = injectSabboraFrontmatter("# Hello\n", "scn_12345678901234567890");
    expect(withFm).toContain("sabbora_id: scn_12345678901234567890");
    const replaced = replaceManagedBlock(
      `Intro\n${MANAGED_START}\nold\n${MANAGED_END}\nOutro`,
      "new diagram",
    );
    expect(replaced).toContain("Intro");
    expect(replaced).toContain("new diagram");
    expect(replaced).not.toContain("old");
    expect(replaced).toContain("Outro");
    expect(
      buildDiagramPrComment({
        sceneId: "scn_abc",
        title: "Auth",
        appUrl: "https://sab.example",
        commitSha: "abcdef123456",
      }),
    ).toContain("`abcdef1`");
  });
});

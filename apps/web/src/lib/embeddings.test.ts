import { describe, expect, it } from "vitest";
import { cosineSimilarity, localEmbed } from "./embeddings.ts";

describe("smart connections embeddings", () => {
  it("ranks semantically closer Arabic/English docs higher than unrelated text", () => {
    const a = localEmbed("Keycloak BFF OIDC session cookie in Redis");
    const b = localEmbed("Envoy ExtAuthz checks BFF session cookie for Keycloak");
    const c = localEmbed("PostgreSQL vacuum tuning and WAL segment sizes");

    expect(cosineSimilarity(a, b)).toBeGreaterThan(cosineSimilarity(a, c));
  });

  it("handles Arabic normalization seamlessly", () => {
    const a = localEmbed("مِعْمَارِيَّةُ الشبكة");
    const b = localEmbed("معماريه الشبكه");
    expect(cosineSimilarity(a, b)).toBeGreaterThan(0.95);
  });
});

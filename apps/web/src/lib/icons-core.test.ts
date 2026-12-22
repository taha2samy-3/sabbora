import { describe, expect, it } from "vitest";
import { isIconName, rankIcons } from "./icons-core.ts";

describe("rankIcons", () => {
  const hits = [
    "qingicon:rabbitmq",
    "devicon:rabbitmq-wordmark",
    "simple-icons:rabbitmq",
    "logos:rabbitmq",
    "logos:rabbitmq-icon",
    "evil:../../x",
  ];
  it("puts colored logo sets and plain marks first, drops bad names", () => {
    const r = rankIcons(hits, "rabbitmq").map((h) => h.icon);
    expect(r[0]).toBe("logos:rabbitmq-icon");
    expect(r).not.toContain("evil:../../x");
    expect(r.indexOf("devicon:rabbitmq-wordmark")).toBeGreaterThan(
      r.indexOf("simple-icons:rabbitmq"),
    );
  });
  it("filters by style", () => {
    expect(rankIcons(hits, "rabbitmq", "mono").every((h) => !h.color)).toBe(true);
    expect(rankIcons(hits, "rabbitmq", "color").every((h) => h.color)).toBe(true);
  });
  it("checks icon names", () => {
    expect(isIconName("logos:postgresql")).toBe(true);
    expect(isIconName("logos:../x")).toBe(false);
    expect(isIconName("https://x")).toBe(false);
  });
});

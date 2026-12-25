import { describe, expect, it } from "vitest";
import { splitDocSlides } from "./doc-slides.ts";

describe("splitDocSlides", () => {
  it("splits on horizontal rules while ignoring dividers inside code fences", () => {
    const md = [
      "# Slide 1",
      "Intro",
      "---",
      "# Slide 2",
      "```yaml",
      "---",
      "key: val",
      "```",
      "---",
      "# Slide 3",
    ].join("\n");
    expect(splitDocSlides(md)).toHaveLength(3);
    expect(splitDocSlides(md)[1]).toContain("key: val");
  });
});

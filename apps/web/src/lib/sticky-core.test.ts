import { describe, expect, it } from "vitest";
import {
  DEFAULT_STICKY_FILL,
  fillOf,
  fitText,
  levelOfFill,
  markdownToPlain,
} from "./sticky-core.ts";

describe("sticky colors are note levels", () => {
  it("maps both ways, case-insensitively", () => {
    expect(levelOfFill(fillOf("red"))).toBe("red");
    expect(levelOfFill("#FFC9C9")).toBe("red");
    expect(levelOfFill("#123456")).toBeNull();
    // a plain new sticky has no level; "Warning" is a darker yellow
    expect(fillOf(null)).toBe(DEFAULT_STICKY_FILL);
    expect(levelOfFill(DEFAULT_STICKY_FILL)).toBeNull();
  });
});

describe("markdownToPlain", () => {
  it("drops Markdown marks and keeps the words", () => {
    expect(
      markdownToPlain(
        "## Review\n**ده آخر مقاس؟** see [spec](https://x.y)\n- [x] done\n- todo\n`code`",
      ),
    ).toBe("Review\nده آخر مقاس؟ see spec\n☑ done\n• todo\ncode");
  });
  it("cuts long text with an ellipsis", () => {
    const out = markdownToPlain("a".repeat(400), 10);
    expect(out).toHaveLength(10);
    expect(out.endsWith("…")).toBe(true);
  });
});

describe("fitText", () => {
  // every character is half the font size wide
  const measure = (line: string, size: number) => line.length * size * 0.5;
  it("wraps words to the width", () => {
    expect(fitText("aaaa bbbb cccc", measure, { width: 40, height: 500 }, [10])).toEqual({
      text: "aaaa\nbbbb\ncccc",
      size: 10,
    });
  });
  it("shrinks the font until the text fits the height", () => {
    const out = fitText(
      "one two three four five six",
      measure,
      { width: 60, height: 40 },
      [20, 10],
    );
    expect(out.size).toBe(10);
  });
  it("cuts a word longer than a line", () => {
    expect(fitText("abcdefgh", measure, { width: 20, height: 500 }, [10]).text).toBe("abcd\nefgh");
  });
});

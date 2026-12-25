import { describe, expect, it } from "vitest";
import { extractFlashcards, reviewSm2 } from "./sm2.ts";

describe("SM-2 spaced repetition", () => {
  it("advances intervals on Good/Easy and resets on Again", () => {
    const now = new Date("2026-12-25T00:00:00Z");
    const r1 = reviewSm2({ easeFactor: 2.5, intervalDays: 0, repetitions: 0 }, 4, now);
    expect(r1.repetitions).toBe(1);
    expect(r1.intervalDays).toBe(1);

    const r2 = reviewSm2(r1, 4, now);
    expect(r2.repetitions).toBe(2);
    expect(r2.intervalDays).toBe(6);

    const r3 = reviewSm2(r2, 5, now);
    expect(r3.intervalDays).toBeGreaterThan(6);

    const reset = reviewSm2(r3, 0, now);
    expect(reset.repetitions).toBe(0);
    expect(reset.intervalDays).toBe(1);
  });

  it("extracts Q/A and :: flashcards from Markdown", () => {
    const cards = extractFlashcards(`
Q: What is BFF?
A: Backend For Frontend keeping JWTs out of the browser.

PKCE :: Prevents authorization code interception
`);
    expect(cards).toEqual([
      { front: "What is BFF?", back: "Backend For Frontend keeping JWTs out of the browser." },
      { front: "PKCE", back: "Prevents authorization code interception" },
    ]);
  });
});

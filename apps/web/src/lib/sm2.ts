// Pure SM-2 Spaced Repetition scheduler & flashcard extractor for `#review` docs (Phase 5).

export type ReviewState = {
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
};

export type Sm2Quality = 0 | 3 | 4 | 5; // Again | Hard | Good | Easy

export function reviewSm2(
  card: ReviewState,
  quality: Sm2Quality,
  now = new Date(),
): ReviewState & { dueAt: Date } {
  let { easeFactor, intervalDays, repetitions } = card;
  if (quality < 3) {
    repetitions = 0;
    intervalDays = 1;
  } else {
    if (repetitions === 0) intervalDays = 1;
    else if (repetitions === 1) intervalDays = 6;
    else intervalDays = Math.max(1, Math.round(intervalDays * easeFactor));
    repetitions += 1;
  }
  const q = quality;
  easeFactor = Math.max(
    1.3,
    Number((easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(3)),
  );
  const dueAt = new Date(now.getTime() + intervalDays * 86_400_000);
  return { easeFactor, intervalDays, repetitions, dueAt };
}

/** Extract flashcards from Markdown lines using `Q: ...` / `A: ...` or `Front :: Back`. */
export function extractFlashcards(md: string): { front: string; back: string }[] {
  const out: { front: string; back: string }[] = [];
  const lines = md.split(/\r?\n/);
  let pendingQ: string | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^Q:\s*/i.test(line)) {
      pendingQ = line.replace(/^Q:\s*/i, "").trim();
      continue;
    }
    if (pendingQ && /^A:\s*/i.test(line)) {
      const back = line.replace(/^A:\s*/i, "").trim();
      if (pendingQ && back) out.push({ front: pendingQ, back });
      pendingQ = null;
      continue;
    }
    const sep = line.indexOf(" :: ");
    if (sep > 0) {
      const front = line.slice(0, sep).trim();
      const back = line.slice(sep + 4).trim();
      if (front && back) out.push({ front, back });
    }
  }
  return out;
}

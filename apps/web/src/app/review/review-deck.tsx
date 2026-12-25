"use client";
import { useEffect, useState } from "react";
import { button } from "../ui.tsx";

type Card = {
  id: string;
  sceneId: string | null;
  front: string;
  back: string;
  intervalDays: number;
};

export function ReviewDeck() {
  const [cards, setCards] = useState<Card[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/review", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { cards: [] }))
      .then((d: { cards: Card[] }) => setCards(d.cards ?? []))
      .finally(() => setLoading(false));
  }, []);

  const current = cards[0];

  const rate = async (quality: 0 | 3 | 4 | 5) => {
    if (!current) return;
    await fetch("/api/review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cardId: current.id, quality }),
    });
    setRevealed(false);
    setCards((prev) => prev.slice(1));
  };

  if (loading) return <p className="text-sm text-stone-500">Syncing #review flashcards…</p>;
  if (!current) {
    return (
      <div
        data-testid="review-empty"
        className="rounded-xl border border-stone-200 bg-surface p-8 text-center text-sm text-stone-600"
      >
        All caught up! Tag any Doc with <code>#review</code> and add <code>Q: ... / A: ...</code> or{" "}
        <code>Term :: Definition</code> lines.
      </div>
    );
  }

  return (
    <div
      data-testid="review-card"
      className="mx-auto max-w-xl space-y-6 rounded-2xl border border-stone-200 bg-surface p-8 shadow-sm"
    >
      <p className="text-xs font-medium text-stone-400">{cards.length} due today</p>
      <h2 dir="auto" className="text-xl font-semibold text-stone-900">
        {current.front}
      </h2>
      {revealed ? (
        <>
          <div
            dir="auto"
            className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-stone-800"
          >
            {current.back}
          </div>
          <div className="grid grid-cols-4 gap-2">
            <button type="button" onClick={() => void rate(0)} className={button("secondary")}>
              Again
            </button>
            <button type="button" onClick={() => void rate(3)} className={button("secondary")}>
              Hard
            </button>
            <button type="button" onClick={() => void rate(4)} className={button("primary")}>
              Good
            </button>
            <button type="button" onClick={() => void rate(5)} className={button("secondary")}>
              Easy
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          data-testid="review-reveal"
          onClick={() => setRevealed(true)}
          className={button("primary", "md", "w-full")}
        >
          Show answer
        </button>
      )}
    </div>
  );
}

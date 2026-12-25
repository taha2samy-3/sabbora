"use client";
// Reusable personal bookmark toggle for boards, docs, folders, and books (Phase 4A).
import { Star } from "lucide-react";
import { useEffect, useState } from "react";
import { cx } from "./ui.tsx";

export function BookmarkButton({
  kind,
  targetId,
  label,
  spaceId,
  className,
}: {
  kind: "board" | "doc" | "folder" | "book";
  targetId: string;
  label: string;
  spaceId?: string;
  className?: string;
}) {
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/bookmarks", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { bookmarks?: { kind: string; targetId: string }[] } | null) => {
        if (cancelled || !data?.bookmarks) return;
        setSaved(data.bookmarks.some((b) => b.kind === kind && b.targetId === targetId));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [kind, targetId]);

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    const next = !saved;
    setSaved(next);
    try {
      const res = await fetch("/api/bookmarks", {
        method: next ? "POST" : "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          next
            ? { kind, targetId, label, meta: spaceId ? { spaceId } : undefined }
            : { kind, targetId },
        ),
      });
      if (!res.ok) setSaved(!next);
    } catch {
      setSaved(!next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      data-testid="bookmark-button"
      aria-pressed={saved}
      aria-label={saved ? "Remove bookmark" : "Bookmark"}
      title={saved ? "Remove bookmark" : "Pin to bookmarks"}
      onClick={() => void toggle()}
      className={cx(
        "inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-stone-700 transition-colors hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
        saved && "text-amber-500 hover:text-amber-600",
        className,
      )}
    >
      <Star className={cx("h-4 w-4", saved && "fill-current")} aria-hidden />
    </button>
  );
}

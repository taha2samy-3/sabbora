"use client";
// Full-screen Markdown Doc Slides presenter (/d/[sceneId]/slides) split on `---`.
import { markdownToHtml } from "@sabbora/rich-blocks/markdown";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { button } from "../../../ui.tsx";

export function DocSlidesView({
  sceneId,
  title,
  slides,
  dir,
}: {
  sceneId: string;
  title: string;
  slides: string[];
  dir: "auto" | "rtl" | "ltr";
}) {
  const [idx, setIdx] = useState(0);
  const current = slides[idx] ?? "";
  const html = useMemo(() => markdownToHtml(current, dir, { alerts: true }), [current, dir]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        setIdx((i) => Math.min(slides.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [slides.length]);

  return (
    <div className="flex min-h-dvh flex-col bg-surface text-stone-900">
      <header className="flex h-12 items-center justify-between border-b border-stone-200 px-4 text-sm">
        <span dir="auto" className="truncate font-semibold">
          {title}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-xs text-stone-500 tabular-nums">
            {idx + 1} / {slides.length}
          </span>
          <Link href={`/d/${sceneId}`} className={button("ghost", "sm")}>
            <X className="h-4 w-4" aria-hidden />
            Exit
          </Link>
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center p-8">
        <article
          dir={dir === "auto" ? undefined : dir}
          className="note-md sab-doc-prose w-full max-w-3xl text-lg leading-relaxed"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized HTML from markdownToHtml
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </main>
      <footer className="flex items-center justify-center gap-3 border-t border-stone-200 py-3">
        <button
          type="button"
          disabled={idx === 0}
          onClick={() => setIdx((i) => Math.max(0, i - 1))}
          className={button("secondary", "sm")}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Prev
        </button>
        <button
          type="button"
          disabled={idx >= slides.length - 1}
          onClick={() => setIdx((i) => Math.min(slides.length - 1, i + 1))}
          className={button("secondary", "sm")}
        >
          Next
          <ArrowRight className="h-4 w-4" aria-hidden />
        </button>
      </footer>
    </div>
  );
}

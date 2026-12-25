"use client";
// Smart Connections widget showing semantically related Docs & Boards (Phase 5).
import { FileText, LayoutDashboard, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

type RelatedItem = { id: string; title: string; kind: string; score: number; url: string };

export function SmartRelatedWidget({ sceneId }: { sceneId: string }) {
  const [items, setItems] = useState<RelatedItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/scenes/${sceneId}/related`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { related?: RelatedItem[] } | null) => {
        if (!cancelled && d?.related) setItems(d.related);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [sceneId]);

  if (!items.length) return null;

  return (
    <div data-testid="related-widget" className="mt-4 border-t border-stone-200 pt-3">
      <p className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
        <Sparkles className="h-3 w-3 text-brand" aria-hidden />
        Related
      </p>
      <ul className="flex flex-col gap-1 text-xs">
        {items.slice(0, 5).map((r) => (
          <li key={r.id}>
            <Link
              href={r.url}
              className="flex items-center justify-between gap-1 rounded px-1.5 py-1 text-stone-600 hover:bg-stone-100 hover:text-stone-900"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {r.kind === "doc" ? (
                  <FileText className="h-3 w-3 shrink-0 text-brand" aria-hidden />
                ) : (
                  <LayoutDashboard className="h-3 w-3 shrink-0 text-stone-400" aria-hidden />
                )}
                <span dir="auto" className="truncate">
                  {r.title}
                </span>
              </span>
              <span className="shrink-0 text-[10px] text-stone-400">
                {Math.round(r.score * 100)}%
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

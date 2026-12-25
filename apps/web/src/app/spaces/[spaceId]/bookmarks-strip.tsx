"use client";
// Pinned bookmarks & saved Doc+Canvas Split Workspaces strip on the dashboard (Phase 4A).
import { BookOpen, Columns2, FileText, Folder, LayoutDashboard, Star, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

type BookmarkItem = {
  id: string;
  kind: "board" | "doc" | "folder" | "book" | "workspace";
  targetId: string;
  label: string;
  meta: { boardId?: string; docId?: string; spaceId?: string };
};

function hrefFor(b: BookmarkItem): string {
  if (b.kind === "doc") return `/d/${b.targetId}`;
  if (b.kind === "book") return `/books/${b.targetId}`;
  if (b.kind === "folder") {
    return b.meta.spaceId ? `/spaces/${b.meta.spaceId}?folder=${b.targetId}` : "/";
  }
  if (b.kind === "workspace" && b.meta.boardId && b.meta.docId) {
    return `/s/${b.meta.boardId}?doc=${b.meta.docId}`;
  }
  return `/s/${b.targetId}`;
}

function IconFor({ kind }: { kind: BookmarkItem["kind"] }) {
  if (kind === "doc") return <FileText className="h-3.5 w-3.5 text-brand" aria-hidden />;
  if (kind === "book") return <BookOpen className="h-3.5 w-3.5 text-emerald-600" aria-hidden />;
  if (kind === "folder") return <Folder className="h-3.5 w-3.5 text-amber-600" aria-hidden />;
  if (kind === "workspace") return <Columns2 className="h-3.5 w-3.5 text-violet-600" aria-hidden />;
  return <LayoutDashboard className="h-3.5 w-3.5 text-stone-500" aria-hidden />;
}

export function BookmarksStrip() {
  const [items, setItems] = useState<BookmarkItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/bookmarks", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { bookmarks?: BookmarkItem[] } | null) => {
        if (!cancelled && d?.bookmarks) setItems(d.bookmarks);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!items.length) return null;

  const remove = async (id: string) => {
    setItems((prev) => prev.filter((x) => x.id !== id));
    await fetch("/api/bookmarks", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    }).catch(() => undefined);
  };

  return (
    <section
      data-testid="bookmarks-strip"
      aria-label="Pinned bookmarks"
      className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-surface px-3 py-2"
    >
      <span className="inline-flex items-center gap-1 pe-1 text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
        <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden />
        Pinned
      </span>
      {items.map((b) => (
        <span
          key={b.id}
          className="group inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 ps-2 pe-1 py-1 text-xs text-stone-700 hover:border-brand/40"
        >
          <IconFor kind={b.kind} />
          <Link href={hrefFor(b)} dir="auto" className="max-w-44 truncate hover:text-stone-900">
            {b.label}
          </Link>
          <button
            type="button"
            aria-label={`Unpin ${b.label}`}
            onClick={() => void remove(b.id)}
            className="cursor-pointer rounded p-0.5 text-stone-400 hover:bg-stone-200 hover:text-stone-700"
          >
            <X className="h-3 w-3" aria-hidden />
          </button>
        </span>
      ))}
    </section>
  );
}

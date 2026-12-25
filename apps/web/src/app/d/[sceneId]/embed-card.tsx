"use client";
// Permission-checked live embed card for Obsidian-style transclusions (![[board:...]] / ![[doc:...]]).
import { ArrowUpRight, FileText, LayoutDashboard, Lock } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { DocTransclusion } from "../../../lib/doc-core.ts";

type EmbedData =
  | { accessible: false; id: string }
  | {
      accessible: true;
      kind: "board";
      id: string;
      title: string;
      thumbnailUrl: string | null;
      frames: { id: string; name: string }[];
      url: string;
    }
  | {
      accessible: true;
      kind: "doc";
      id: string;
      title: string;
      excerpt: string;
      url: string;
    };

export function EmbedCard({ sceneId, embed }: { sceneId: string; embed: DocTransclusion }) {
  const [data, setData] = useState<EmbedData | null>(null);

  useEffect(() => {
    let gone = false;
    const qs = new URLSearchParams();
    if (embed.fragment) qs.set("fragment", embed.fragment);
    if (embed.fragmentKind) qs.set("kind", embed.fragmentKind);
    fetch(`/api/docs/${sceneId}/embed/${embed.targetId}?${qs.toString()}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { accessible: false, id: embed.targetId }))
      .then((d: EmbedData) => {
        if (!gone) setData(d);
      })
      .catch(() => {
        if (!gone) setData({ accessible: false, id: embed.targetId });
      });
    return () => {
      gone = true;
    };
  }, [sceneId, embed.targetId, embed.fragment, embed.fragmentKind]);

  if (!data) {
    return (
      <div className="my-4 h-24 animate-pulse rounded-xl border border-stone-200 bg-stone-50" />
    );
  }

  if (!data.accessible) {
    return (
      <div
        data-testid="embed-no-access"
        className="my-4 flex items-center gap-2.5 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-500"
      >
        <Lock className="h-4 w-4 shrink-0" aria-hidden />
        <span>Embedded item is unavailable or you don&apos;t have access.</span>
      </div>
    );
  }

  if (data.kind === "doc") {
    return (
      <Link
        href={
          embed.fragment && embed.fragmentKind === "heading"
            ? `${data.url}#${encodeURIComponent(embed.fragment)}`
            : data.url
        }
        data-testid="embed-card-doc"
        className="my-4 block rounded-xl border border-stone-200 bg-surface p-4 shadow-xs transition hover:border-brand/50 hover:shadow-sm"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 font-medium text-stone-900">
            <FileText className="h-4 w-4 text-brand" aria-hidden />
            <span dir="auto">{data.title}</span>
          </span>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
        </div>
        {data.excerpt && (
          <p dir="auto" className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-stone-600">
            {data.excerpt}
          </p>
        )}
      </Link>
    );
  }

  return (
    <div
      data-testid="embed-card-board"
      className="my-5 overflow-hidden rounded-xl border border-stone-200 bg-surface shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-stone-100 bg-stone-50/70 px-3.5 py-2 text-xs">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-stone-800">
          <LayoutDashboard className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden />
          <span dir="auto" className="truncate">
            {data.title}
          </span>
          {embed.fragment && (
            <span className="shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-[10px] text-brand-strong">
              {embed.fragmentKind}: {embed.fragment}
            </span>
          )}
        </span>
        <Link
          href={data.url}
          className="inline-flex shrink-0 items-center gap-1 font-medium text-brand hover:underline"
        >
          Open in Canvas
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </div>
      <Link href={data.url} className="block p-3">
        {data.thumbnailUrl ? (
          // biome-ignore lint/performance/noImgElement: private permission-checked board thumbnail
          <img
            src={data.thumbnailUrl}
            alt={data.title}
            className="board-thumb mx-auto max-h-96 w-full rounded-lg object-contain"
          />
        ) : (
          <div className="flex h-36 flex-col items-center justify-center gap-1.5 rounded-lg bg-stone-50 text-stone-400">
            <LayoutDashboard className="h-7 w-7" strokeWidth={1.5} aria-hidden />
            <span className="text-xs">Empty board — click to draw</span>
          </div>
        )}
      </Link>
      {data.frames.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-t border-stone-100 px-3.5 py-2">
          {data.frames.slice(0, 8).map((f) => (
            <Link
              key={f.id}
              href={`/s/${data.id}?el=${f.id}`}
              className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] text-stone-700 hover:border-brand hover:text-brand-strong"
            >
              {f.name}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

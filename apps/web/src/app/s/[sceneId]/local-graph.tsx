"use client";
// Local neighborhood graph (Depth 1/2) + Unlinked Mentions panel for daily Doc & Board context.
import { Network, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { type GraphEdge, type GraphNode, layoutGraph } from "../../../lib/graph-core.ts";

type Mention = {
  board_id: string;
  board_title: string;
  kind: string;
  snippet: string;
  term: string;
  url: string;
};

export function LocalGraphWidget({ sceneId }: { sceneId: string }) {
  const [depth, setDepth] = useState<1 | 2>(1);
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [mentions, setMentions] = useState<Mention[]>([]);

  useEffect(() => {
    let gone = false;
    fetch(`/api/graph?focus=${sceneId}&depth=${depth}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { nodes?: GraphNode[]; edges?: GraphEdge[] } | null) => {
        if (!gone && d) {
          setNodes(d.nodes ?? []);
          setEdges(d.edges ?? []);
        }
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [sceneId, depth]);

  useEffect(() => {
    let gone = false;
    fetch(`/api/scenes/${sceneId}/mentions`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { mentions?: Mention[] } | null) => {
        if (!gone && d) setMentions(d.mentions ?? []);
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [sceneId]);

  const W = 240;
  const H = 160;
  const pos = useMemo(() => layoutGraph(nodes, edges, W, H), [nodes, edges]);

  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-stone-200 pt-3 text-xs">
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="inline-flex items-center gap-1 font-semibold text-stone-700">
            <Network className="h-3.5 w-3.5 opacity-70" aria-hidden />
            Local graph
          </span>
          <div className="flex gap-1 text-[10px]">
            {([1, 2] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDepth(d)}
                className={`cursor-pointer rounded px-1.5 py-0.5 ${
                  depth === d
                    ? "bg-brand-soft font-semibold text-brand-strong"
                    : "text-stone-500 hover:bg-stone-100"
                }`}
              >
                {d} hop
              </button>
            ))}
            <Link
              href="/graph"
              className="rounded px-1.5 py-0.5 text-stone-500 hover:bg-stone-100"
              title="Open full Knowledge Graph"
            >
              All
            </Link>
          </div>
        </div>
        {nodes.length <= 1 ? (
          <p className="text-[11px] text-stone-400">No linked neighbors yet.</p>
        ) : (
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full rounded-lg border border-stone-200 bg-surface"
            role="img"
            aria-label="Local link neighborhood"
          >
            {edges.map((e) => {
              const a = pos.get(e.from);
              const b = pos.get(e.to);
              if (!a || !b) return null;
              return (
                <line
                  key={`${e.from}-${e.to}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke="#cbd5e1"
                  strokeWidth={1.2}
                />
              );
            })}
            {nodes.map((n) => {
              const p = pos.get(n.id);
              if (!p) return null;
              const isSelf = n.id === sceneId;
              return (
                <Link key={n.id} href={n.url}>
                  <g transform={`translate(${p.x},${p.y})`}>
                    <circle
                      r={isSelf ? 7 : 5}
                      fill={
                        isSelf ? "#111827" : n.kind === "doc" ? "#059669" : "var(--color-brand)"
                      }
                    />
                    <text y={14} textAnchor="middle" className="fill-stone-600 text-[8px]">
                      {n.title.length > 14 ? `${n.title.slice(0, 12)}…` : n.title}
                    </text>
                  </g>
                </Link>
              );
            })}
          </svg>
        )}
      </div>

      {mentions.length > 0 && (
        <div>
          <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold tracking-wide text-stone-500 uppercase">
            <Sparkles className="h-3 w-3" aria-hidden />
            Unlinked mentions ({mentions.length})
          </div>
          <ul className="flex flex-col gap-1">
            {mentions.map((m) => (
              <li key={m.board_id}>
                <Link
                  href={m.url}
                  className="block rounded-md border border-stone-200 bg-surface px-2 py-1.5 hover:border-brand/50"
                >
                  <div dir="auto" className="truncate font-medium text-stone-800">
                    {m.board_title}
                  </div>
                  <div dir="auto" className="truncate text-[10px] text-stone-500">
                    Mentions “{m.term}”
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

"use client";
// Dual-layer Knowledge Graph Observatory (/graph): search, tag/type color groups,
// wheel zoom + drag pan, Orphans & Tag filters.
import { FileText, LayoutDashboard, Loader2, Network, RotateCcw, Search, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type GraphEdge, type GraphNode, layoutGraph } from "../../lib/graph-core.ts";
import { Badge, button, cx, inputClass, selectClass } from "../ui.tsx";

const TAG_PALETTE = [
  "#6965db",
  "#059669",
  "#d97706",
  "#0284c7",
  "#e11d48",
  "#7c3aed",
  "#0d9488",
  "#ea580c",
];

function tagColor(tag: string): string {
  let h = 0;
  for (const ch of tag) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return TAG_PALETTE[Math.abs(h) % TAG_PALETTE.length] ?? "#6965db";
}

export function GraphView({ spaces }: { spaces: { id: string; name: string }[] }) {
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [spaceId, setSpaceId] = useState("");
  const [tag, setTag] = useState("");
  const [orphansOnly, setOrphansOnly] = useState(false);
  const [colorBy, setColorBy] = useState<"type" | "tag">("type");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 });
  const panRef = useRef<{ sx: number; sy: number; vx: number; vy: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (spaceId) qs.set("spaceId", spaceId);
      if (tag) qs.set("tag", tag);
      if (orphansOnly) qs.set("orphans", "1");
      const res = await fetch(`/api/graph?${qs.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        nodes: GraphNode[];
        edges: GraphEdge[];
        allTags: string[];
      };
      setNodes(data.nodes ?? []);
      setEdges(data.edges ?? []);
      setAllTags(data.allTags ?? []);
      setSelected((prev) => (prev ? (data.nodes.find((n) => n.id === prev.id) ?? null) : null));
    } finally {
      setLoading(false);
    }
  }, [spaceId, tag, orphansOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const W = 960;
  const H = 600;
  const positions = useMemo(() => layoutGraph(nodes, edges, W, H), [nodes, edges]);
  const orphanCount = useMemo(() => nodes.filter((n) => n.orphan).length, [nodes]);
  const needle = search.trim().toLowerCase();

  const focusNodeId = hoveredId ?? selected?.id ?? null;
  const neighborIds = useMemo(() => {
    if (!focusNodeId) return null;
    const s = new Set<string>([focusNodeId]);
    for (const e of edges) {
      if (e.from === focusNodeId) s.add(e.to);
      if (e.to === focusNodeId) s.add(e.from);
    }
    return s;
  }, [focusNodeId, edges]);

  const vbW = W / view.zoom;
  const vbH = H / view.zoom;

  return (
    <div className="flex h-[calc(100dvh-4rem)] flex-col bg-canvas">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-stone-200 bg-surface px-6 py-3 text-sm">
        <span className="inline-flex items-center gap-2 font-semibold text-stone-900">
          <Network className="h-4 w-4 text-brand" aria-hidden />
          Knowledge Graph
        </span>
        <div className="relative">
          <Search
            className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400"
            aria-hidden
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Find node…"
            aria-label="Find node"
            className={cx(inputClass, "h-8 w-40 ps-8 text-xs")}
          />
        </div>
        <select
          aria-label="Filter by space"
          value={spaceId}
          onChange={(e) => setSpaceId(e.target.value)}
          className={cx(selectClass, "h-8 w-40 text-xs")}
        >
          <option value="">All spaces</option>
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by tag"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          className={cx(selectClass, "h-8 w-36 text-xs")}
        >
          <option value="">All tags</option>
          {allTags.map((t) => (
            <option key={t} value={t}>
              #{t}
            </option>
          ))}
        </select>
        <select
          aria-label="Color nodes by"
          value={colorBy}
          onChange={(e) => setColorBy(e.target.value as "type" | "tag")}
          className={cx(selectClass, "h-8 w-32 text-xs")}
        >
          <option value="type">Color: Type</option>
          <option value="tag">Color: Tag</option>
        </select>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-stone-700">
          <input
            type="checkbox"
            checked={orphansOnly}
            onChange={(e) => setOrphansOnly(e.target.checked)}
            className="accent-brand"
          />
          Orphans ({orphanCount})
        </label>
        <button
          type="button"
          onClick={() => setView({ x: 0, y: 0, zoom: 1 })}
          aria-label="Reset zoom"
          className={button("ghost", "sm", "h-8 gap-1 px-2 text-xs")}
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden />
          Reset
        </button>
        <span className="ms-auto flex items-center gap-3 text-xs text-stone-500">
          {colorBy === "type" && (
            <span className="hidden items-center gap-2 lg:inline-flex">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-brand" aria-hidden />
                Board
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" aria-hidden />
                Doc
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  className="h-2.5 w-2.5 rounded-full border border-dashed border-amber-500"
                  aria-hidden
                />
                Orphan
              </span>
            </span>
          )}
          <span>
            {nodes.length} nodes · {edges.length} links
          </span>
        </span>
      </div>

      <div
        className="relative min-h-0 flex-1 overflow-hidden"
        onWheel={(e) => {
          const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
          setView((v) => {
            const zoom = Math.min(4, Math.max(0.5, v.zoom * factor));
            return { ...v, zoom };
          });
        }}
        onPointerDown={(e) => {
          if ((e.target as Element).closest("[role=button]")) return;
          panRef.current = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
        }}
        onPointerMove={(e) => {
          const p = panRef.current;
          if (!p) return;
          const dx = (e.clientX - p.sx) / view.zoom;
          const dy = (e.clientY - p.sy) / view.zoom;
          setView((v) => ({ ...v, x: p.vx - dx, y: p.vy - dy }));
        }}
        onPointerUp={() => {
          panRef.current = null;
        }}
        onPointerLeave={() => {
          panRef.current = null;
        }}
      >
        {loading ? (
          <div className="flex h-full items-center justify-center text-sm text-stone-500">
            <Loader2 className="me-2 h-4 w-4 animate-spin" aria-hidden />
            Loading graph…
          </div>
        ) : nodes.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-stone-500">
            No items match the current filters.
          </div>
        ) : (
          <svg
            viewBox={`${view.x} ${view.y} ${vbW} ${vbH}`}
            className="h-full w-full cursor-grab active:cursor-grabbing"
            data-testid="global-graph-svg"
            role="img"
            aria-label="Knowledge graph of boards and docs"
          >
            {edges
              .filter(
                (e, idx, arr) =>
                  arr.findIndex((o) => o.from === e.from && o.to === e.to && o.kind === e.kind) ===
                  idx,
              )
              .map((e) => {
                const a = positions.get(e.from);
                const b = positions.get(e.to);
                if (!a || !b) return null;
                const hi = focusNodeId !== null && (focusNodeId === e.from || focusNodeId === e.to);
                const dim = focusNodeId !== null && !hi;
                return (
                  <line
                    key={`${e.from}->${e.to}:${e.kind}`}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={hi ? "var(--color-brand)" : "var(--color-stone-300)"}
                    strokeWidth={hi ? 2 : 1.1}
                    strokeOpacity={hi ? 0.95 : dim ? 0.15 : 0.65}
                  />
                );
              })}
            {nodes.map((n) => {
              const p = positions.get(n.id);
              if (!p) return null;
              const r = Math.min(20, 8 + (n.degree ?? 0) * 1.8);
              const fill =
                colorBy === "tag" && n.tags[0]
                  ? tagColor(n.tags[0])
                  : n.kind === "doc"
                    ? "#059669"
                    : "var(--color-brand)";
              const active = selected?.id === n.id;
              const searchMatch =
                !needle ||
                n.title.toLowerCase().includes(needle) ||
                n.tags.some((t) => t.toLowerCase().includes(needle));
              const dim = (neighborIds !== null && !neighborIds.has(n.id)) || !searchMatch;
              return (
                // biome-ignore lint/a11y/useSemanticElements: SVG <g> node inside <svg> cannot be an HTML <button>
                <g
                  key={n.id}
                  transform={`translate(${p.x},${p.y})`}
                  role="button"
                  tabIndex={0}
                  aria-label={n.title}
                  opacity={dim ? 0.2 : 1}
                  className="cursor-pointer outline-none transition-opacity"
                  onMouseEnter={() => setHoveredId(n.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => setSelected(n)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelected(n);
                    }
                  }}
                >
                  <circle
                    r={active ? r + 4 : r}
                    fill={fill}
                    fillOpacity={active ? 1 : 0.88}
                    stroke={active ? "#111827" : n.orphan ? "#f59e0b" : "#ffffff"}
                    strokeWidth={active ? 2.5 : n.orphan ? 2 : 1.5}
                    strokeDasharray={!active && n.orphan ? "3 2" : undefined}
                  />
                  <text
                    y={r + 13}
                    textAnchor="middle"
                    className="fill-stone-700 text-[10px] font-medium"
                  >
                    {n.title.length > 22 ? `${n.title.slice(0, 20)}…` : n.title}
                  </text>
                </g>
              );
            })}
          </svg>
        )}

        {selected && (
          <div className="absolute end-4 bottom-4 w-72 rounded-xl border border-stone-200 bg-surface p-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                {selected.kind === "doc" ? (
                  <FileText className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
                ) : (
                  <LayoutDashboard className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                )}
                <h2 dir="auto" className="truncate text-sm font-semibold text-stone-900">
                  {selected.title}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close details"
                onClick={() => setSelected(null)}
                className="rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone={selected.kind === "doc" ? "brand" : "neutral"}>{selected.kind}</Badge>
              {selected.status && <Badge tone="amber">{selected.status}</Badge>}
              {selected.orphan && <Badge tone="amber">Orphan</Badge>}
              {selected.tags.map((t) => (
                <Badge key={t}>#{t}</Badge>
              ))}
            </div>
            <p className="mt-2 text-xs text-stone-500">{selected.degree ?? 0} direct links</p>
            <Link href={selected.url} className={button("primary", "sm", "mt-3 w-full")}>
              Open {selected.kind === "doc" ? "doc" : "board"}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

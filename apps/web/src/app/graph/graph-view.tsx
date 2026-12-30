"use client";
// Dual-layer Knowledge Graph Observatory (/graph): search, tag/type colour, wheel zoom +
// drag pan, Orphans & Tag filters, draggable nodes on a live force simulation and an
// Obsidian-style settings panel (Filters · Groups · Display · Forces) kept in localStorage.
import {
  FileText,
  LayoutDashboard,
  Loader2,
  Maximize2,
  Network,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type ColorGroup,
  createForceSim,
  DEFAULT_DISPLAY,
  DEFAULT_FORCES,
  type DisplaySettings,
  type ForceSettings,
  type ForceSim,
  fitViewBox,
  type GraphEdge,
  type GraphNode,
  groupColorFor,
  labelOpacity,
  layoutGraph,
  normalizeDisplay,
  normalizeForces,
  normalizeGroups,
  reheatForceSim,
  setSimRadii,
  settleForceSim,
  simPositions,
  stepForceSim,
  type ViewNode,
  withTagNodes,
} from "../../lib/graph-core.ts";
import { Badge, button, cx, inputClass, selectClass } from "../ui.tsx";
import { GraphSettingsPanel } from "./graph-settings.tsx";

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

const FORCES_KEY = "sabbora.graph.forces";
const DISPLAY_KEY = "sabbora.graph.display";
const GROUPS_KEY = "sabbora.graph.groups";
const W = 960;
const H = 600;
const CENTER = { x: W / 2, y: H / 2 };

function tagColor(tag: string): string {
  let h = 0;
  for (const ch of tag) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return TAG_PALETTE[Math.abs(h) % TAG_PALETTE.length] ?? "#6965db";
}

function readStored<T>(key: string, normalize: (raw: unknown) => T): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? normalize(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function writeStored(key: string, value: unknown): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: settings still apply for this session.
  }
}

function nodeRadius(n: ViewNode, nodeSize: number): number {
  const base =
    n.kind === "tag" ? 5 + Math.min(6, (n.degree ?? 0) * 0.6) : 8 + (n.degree ?? 0) * 1.8;
  return Math.min(20, base) * nodeSize;
}

export function GraphView({ spaces }: { spaces: { id: string; name: string }[] }) {
  const router = useRouter();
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
  const [forces, setForces] = useState<ForceSettings>(DEFAULT_FORCES);
  const [display, setDisplay] = useState<DisplaySettings>(DEFAULT_DISPLAY);
  const [groups, setGroups] = useState<ColorGroup[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const forcesRef = useRef(forces);
  forcesRef.current = forces;
  const simRef = useRef<ForceSim | null>(null);
  const rafRef = useRef<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ i: number; sx: number; sy: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const [positions, setPositions] = useState<Map<string, { x: number; y: number }>>(
    () => new Map(),
  );

  useEffect(() => {
    const f = readStored(FORCES_KEY, normalizeForces);
    if (f) setForces(f);
    const d = readStored(DISPLAY_KEY, normalizeDisplay);
    if (d) setDisplay(d);
    const g = readStored(GROUPS_KEY, normalizeGroups);
    if (g) setGroups(g);
  }, []);

  const kick = useCallback(() => {
    if (rafRef.current !== null) return;
    const loop = () => {
      const sim = simRef.current;
      if (!sim) {
        rafRef.current = null;
        return;
      }
      const alive = stepForceSim(sim, forcesRef.current, CENTER);
      setPositions(simPositions(sim));
      rafRef.current = alive ? requestAnimationFrame(loop) : null;
    };
    rafRef.current = requestAnimationFrame(loop);
  }, []);

  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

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

  // What is drawn: notes, plus `#tag` nodes when "Tags as nodes" is on.
  const graph = useMemo<{ nodes: ViewNode[]; edges: GraphEdge[] }>(
    () => (display.showTags ? withTagNodes(nodes, edges) : { nodes, edges }),
    [nodes, edges, display.showTags],
  );
  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);

  const applyRadii = useCallback(
    (sim: ForceSim) => {
      setSimRadii(sim, (id) => {
        const n = nodeById.get(id);
        return n ? nodeRadius(n, forcesRef.current.nodeSize) : 8;
      });
    },
    [nodeById],
  );

  const restart = useCallback(
    (animate: boolean) => {
      const sim = createForceSim(
        graph.nodes,
        graph.edges,
        layoutGraph(graph.nodes, graph.edges, W, H),
        CENTER,
      );
      applyRadii(sim);
      simRef.current = sim;
      if (animate) {
        kick();
        return;
      }
      // Pre-settle synchronously so the first paint is calm (no motion until the user
      // drags a node or changes a force).
      settleForceSim(sim, forcesRef.current, CENTER);
      const pos = simPositions(sim);
      setPositions(pos);
      setView(fitViewBox(pos.values(), W, H));
    },
    [graph, applyRadii, kick],
  );

  useEffect(() => {
    restart(false);
  }, [restart]);

  const updateForce = (key: keyof ForceSettings, value: number) => {
    const next = normalizeForces({ ...forcesRef.current, [key]: value });
    forcesRef.current = next;
    setForces(next);
    writeStored(FORCES_KEY, next);
    const sim = simRef.current;
    if (!sim) return;
    if (key === "nodeSize") applyRadii(sim);
    reheatForceSim(sim, key === "nodeSize" ? 0.2 : 0.4);
    kick();
  };

  const updateDisplay = (patch: Partial<DisplaySettings>) => {
    setDisplay((prev) => {
      const next = normalizeDisplay({ ...prev, ...patch });
      writeStored(DISPLAY_KEY, next);
      return next;
    });
  };

  const updateGroups = (next: ColorGroup[]) => {
    setGroups(next);
    // Persist only complete groups; blank queries stay in the editor until filled in.
    writeStored(GROUPS_KEY, normalizeGroups(next.filter((g) => g.query.trim())));
  };

  const resetSettings = () => {
    forcesRef.current = DEFAULT_FORCES;
    setForces(DEFAULT_FORCES);
    setDisplay(DEFAULT_DISPLAY);
    setGroups([]);
    writeStored(FORCES_KEY, null);
    writeStored(DISPLAY_KEY, null);
    writeStored(GROUPS_KEY, null);
    const sim = simRef.current;
    if (sim) {
      applyRadii(sim);
      reheatForceSim(sim, 0.6);
      kick();
    }
  };

  const toSvgPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const p = pt.matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  };

  const endDrag = () => {
    const d = dragRef.current;
    const sim = simRef.current;
    dragRef.current = null;
    if (!d || !sim) return;
    sim.fixed[d.i] = 0;
    sim.alphaTarget = 0;
    suppressClickRef.current = d.moved;
    kick();
  };

  const openNode = (n: ViewNode, newTab: boolean) => {
    if (n.kind === "tag" || !n.url) return;
    if (newTab) window.open(n.url, "_blank", "noopener");
    else router.push(n.url);
  };

  const activateNode = (n: ViewNode) => {
    if (n.kind === "tag") {
      // Obsidian opens a tag search; here it highlights every note carrying the tag.
      setSearch(n.tags[0] ?? "");
      return;
    }
    setSelected(n as GraphNode);
  };

  const uniqueEdges = useMemo(() => {
    const seen = new Set<string>();
    return graph.edges.filter((e) => {
      const key = `${e.from}->${e.to}:${e.kind}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [graph.edges]);

  const orphanCount = useMemo(() => nodes.filter((n) => n.orphan).length, [nodes]);
  const needle = search.trim().toLowerCase().replace(/^#/, "");

  const focusNodeId = hoveredId ?? selected?.id ?? null;
  const neighborIds = useMemo(() => {
    if (!focusNodeId) return null;
    const s = new Set<string>([focusNodeId]);
    for (const e of graph.edges) {
      if (e.from === focusNodeId) s.add(e.to);
      if (e.to === focusNodeId) s.add(e.from);
    }
    return s;
  }, [focusNodeId, graph.edges]);

  const activeGroups = useMemo(() => groups.filter((g) => g.query.trim()), [groups]);
  const textOpacity = labelOpacity(view.zoom, display.textFade);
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
          onClick={() => setSettingsOpen((o) => !o)}
          aria-expanded={settingsOpen}
          aria-controls="graph-settings-panel"
          className={button(settingsOpen ? "secondary" : "ghost", "sm", "h-8 gap-1 px-2 text-xs")}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
          Settings
        </button>
        <button
          type="button"
          onClick={() => setView(fitViewBox(positions.values(), W, H))}
          aria-label="Fit graph to view"
          className={button("ghost", "sm", "h-8 gap-1 px-2 text-xs")}
        >
          <Maximize2 className="h-3.5 w-3.5" aria-hidden />
          Fit
        </button>
        <span className="ms-auto flex items-center gap-3 text-xs text-stone-500">
          {colorBy === "type" && activeGroups.length === 0 && (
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
          {activeGroups.length > 0 && (
            <span className="hidden max-w-80 items-center gap-2 overflow-hidden lg:inline-flex">
              {activeGroups.map((g) => (
                <span key={`${g.query}:${g.color}`} className="inline-flex items-center gap-1">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: g.color }}
                    aria-hidden
                  />
                  <span className="truncate">{g.query}</span>
                </span>
              ))}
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
            const zoom = Math.min(4, Math.max(0.2, v.zoom * factor));
            // Zoom around the visible centre instead of the top-left corner.
            return {
              x: v.x + (W / v.zoom - W / zoom) / 2,
              y: v.y + (H / v.zoom - H / zoom) / 2,
              zoom,
            };
          });
        }}
        onPointerDown={(e) => {
          const t = e.target as Element;
          if (t.closest("[role=button]") || t.closest("#graph-settings-panel")) return;
          panRef.current = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          const sim = simRef.current;
          if (d && sim) {
            if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return;
            const pt = toSvgPoint(e.clientX, e.clientY);
            if (!pt) return;
            if (!d.moved) {
              d.moved = true;
              // Capture only once a real drag starts, so a plain click still lands on the node.
              e.currentTarget.setPointerCapture(e.pointerId);
            }
            sim.fixed[d.i] = 1;
            sim.x[d.i] = pt.x;
            sim.y[d.i] = pt.y;
            sim.alphaTarget = 0.3;
            reheatForceSim(sim, 0.3);
            kick();
            return;
          }
          const p = panRef.current;
          if (!p) return;
          const dx = (e.clientX - p.sx) / view.zoom;
          const dy = (e.clientY - p.sy) / view.zoom;
          setView((v) => ({ ...v, x: p.vx - dx, y: p.vy - dy }));
        }}
        onPointerUp={() => {
          panRef.current = null;
          endDrag();
        }}
        onPointerCancel={() => {
          panRef.current = null;
          endDrag();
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
            ref={svgRef}
            viewBox={`${view.x} ${view.y} ${vbW} ${vbH}`}
            className="h-full w-full touch-none cursor-grab active:cursor-grabbing"
            data-testid="global-graph-svg"
            role="img"
            aria-label="Knowledge graph of boards and docs"
          >
            <defs>
              {(["idle", "hi"] as const).map((k) => (
                <marker
                  key={k}
                  id={`graph-arrow-${k}`}
                  viewBox="0 0 10 10"
                  refX="10"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path
                    d="M0,0 L10,5 L0,10 z"
                    fill={k === "hi" ? "var(--color-brand)" : "var(--color-stone-400)"}
                  />
                </marker>
              ))}
            </defs>
            {uniqueEdges.map((e) => {
              const a = positions.get(e.from);
              const b = positions.get(e.to);
              const target = nodeById.get(e.to);
              if (!a || !b || !target) return null;
              const hi = focusNodeId !== null && (focusNodeId === e.from || focusNodeId === e.to);
              const dim = focusNodeId !== null && !hi;
              // With arrows on, stop the line at the target's rim so the head stays visible.
              let x2 = b.x;
              let y2 = b.y;
              if (display.arrows) {
                const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
                const back = nodeRadius(target, forces.nodeSize) + 2;
                x2 = b.x - ((b.x - a.x) / len) * back;
                y2 = b.y - ((b.y - a.y) / len) * back;
              }
              return (
                <line
                  key={`${e.from}->${e.to}:${e.kind}`}
                  x1={a.x}
                  y1={a.y}
                  x2={x2}
                  y2={y2}
                  stroke={hi ? "var(--color-brand)" : "var(--color-stone-300)"}
                  strokeWidth={(hi ? 2 : 1.1) * display.linkThickness}
                  strokeOpacity={hi ? 0.95 : dim ? 0.15 : 0.65}
                  strokeDasharray={e.kind === "tag" ? "3 3" : undefined}
                  markerEnd={
                    display.arrows && e.kind !== "tag"
                      ? `url(#graph-arrow-${hi ? "hi" : "idle"})`
                      : undefined
                  }
                />
              );
            })}
            {graph.nodes.map((n) => {
              const p = positions.get(n.id);
              if (!p) return null;
              const r = nodeRadius(n, forces.nodeSize);
              const fill =
                groupColorFor(n, activeGroups) ??
                (n.kind === "tag"
                  ? "var(--color-stone-400)"
                  : colorBy === "tag" && n.tags[0]
                    ? tagColor(n.tags[0])
                    : n.kind === "doc"
                      ? "#059669"
                      : "var(--color-brand)");
              const active = selected?.id === n.id;
              const searchMatch =
                !needle ||
                n.title.toLowerCase().includes(needle) ||
                n.tags.some((t) => t.toLowerCase().includes(needle));
              const dim = (neighborIds !== null && !neighborIds.has(n.id)) || !searchMatch;
              const focused = active || n.id === focusNodeId;
              return (
                // biome-ignore lint/a11y/useSemanticElements: SVG <g> node inside <svg> cannot be an HTML <button>
                <g
                  key={n.id}
                  transform={`translate(${p.x},${p.y})`}
                  role="button"
                  tabIndex={0}
                  aria-label={n.title}
                  opacity={dim ? 0.2 : 1}
                  className="cursor-pointer outline-none transition-opacity active:cursor-grabbing"
                  onMouseEnter={() => setHoveredId(n.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    const i = simRef.current?.index.get(n.id);
                    if (i === undefined) return;
                    suppressClickRef.current = false;
                    dragRef.current = { i, sx: e.clientX, sy: e.clientY, moved: false };
                  }}
                  onClick={(e) => {
                    if (suppressClickRef.current) {
                      suppressClickRef.current = false;
                      return;
                    }
                    if (e.ctrlKey || e.metaKey) openNode(n, true);
                    else activateNode(n);
                  }}
                  onDoubleClick={() => openNode(n, false)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      openNode(n, false);
                    } else if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      activateNode(n);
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
                    opacity={focused ? 1 : textOpacity}
                    className={cx(
                      "text-[10px] font-medium",
                      n.kind === "tag" ? "fill-stone-500" : "fill-stone-700",
                    )}
                  >
                    {n.title.length > 22 ? `${n.title.slice(0, 20)}…` : n.title}
                  </text>
                </g>
              );
            })}
          </svg>
        )}

        {settingsOpen && (
          <GraphSettingsPanel
            forces={forces}
            display={display}
            groups={groups}
            orphansOnly={orphansOnly}
            onForce={updateForce}
            onDisplay={updateDisplay}
            onGroups={updateGroups}
            onOrphansOnly={setOrphansOnly}
            onAnimate={() => restart(true)}
            onReset={resetSettings}
            onClose={() => setSettingsOpen(false)}
          />
        )}

        {selected && (
          <div className="absolute start-4 bottom-4 w-72 rounded-xl border border-stone-200 bg-surface p-4 shadow-xl">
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

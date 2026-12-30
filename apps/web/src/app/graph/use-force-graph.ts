"use client";
// Shared force-simulation + node-drag state for the global /graph and the sidebar Local graph.
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createForceSim,
  type ForceSettings,
  type ForceSim,
  type GraphEdge,
  layoutGraph,
  reheatForceSim,
  setSimRadii,
  settleForceSim,
  simPositions,
  stepForceSim,
} from "../../lib/graph-core.ts";

export type Positions = Map<string, { x: number; y: number }>;

export function useForceGraph({
  nodes,
  edges,
  width,
  height,
  forces,
  radiusOf,
  radiusKey,
  onSettled,
}: {
  nodes: { id: string }[];
  edges: GraphEdge[];
  width: number;
  height: number;
  forces: ForceSettings;
  /** Visual radius by node id (collision force). Read lazily, so it may close over render state. */
  radiusOf: (id: string) => number;
  /** Change this when radii change (e.g. node size): radii are re-applied and the sim re-heated. */
  radiusKey?: unknown;
  /** Called with the pre-settled positions whenever the graph data changes. */
  onSettled?: (positions: Positions) => void;
}) {
  const center = useMemo(() => ({ x: width / 2, y: height / 2 }), [width, height]);
  const forcesRef = useRef(forces);
  forcesRef.current = forces;
  const radiusRef = useRef(radiusOf);
  radiusRef.current = radiusOf;
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;
  const simRef = useRef<ForceSim | null>(null);
  const rafRef = useRef<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ i: number; sx: number; sy: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const [positions, setPositions] = useState<Positions>(() => new Map());

  const kick = useCallback(() => {
    if (rafRef.current !== null) return;
    const loop = () => {
      const sim = simRef.current;
      if (!sim) {
        rafRef.current = null;
        return;
      }
      const alive = stepForceSim(sim, forcesRef.current, center);
      setPositions(simPositions(sim));
      rafRef.current = alive ? requestAnimationFrame(loop) : null;
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [center]);

  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  const applyRadii = useCallback((sim: ForceSim) => {
    setSimRadii(sim, (id) => radiusRef.current(id));
  }, []);

  /** Rebuild from the deterministic layout: pre-settled (calm first paint) or animated. */
  const restart = useCallback(
    (animate: boolean) => {
      const sim = createForceSim(nodes, edges, layoutGraph(nodes, edges, width, height), center);
      applyRadii(sim);
      simRef.current = sim;
      if (animate) {
        kick();
        return;
      }
      settleForceSim(sim, forcesRef.current, center);
      const pos = simPositions(sim);
      setPositions(pos);
      onSettledRef.current?.(pos);
    },
    [nodes, edges, width, height, center, applyRadii, kick],
  );

  useEffect(() => {
    restart(false);
  }, [restart]);

  /** Wake the simulation after a force change. */
  const reheat = useCallback(
    (alpha: number) => {
      const sim = simRef.current;
      if (!sim) return;
      reheatForceSim(sim, alpha);
      kick();
    },
    [kick],
  );

  const lastRadiusKey = useRef(radiusKey);
  useEffect(() => {
    if (Object.is(lastRadiusKey.current, radiusKey)) return;
    lastRadiusKey.current = radiusKey;
    const sim = simRef.current;
    if (!sim) return;
    applyRadii(sim);
    reheat(0.2);
  }, [radiusKey, applyRadii, reheat]);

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

  /** Node pointerdown: arm a drag (it starts only after the pointer moves 3 px). */
  const startDrag = (id: string, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const i = simRef.current?.index.get(id);
    if (i === undefined) return;
    suppressClickRef.current = false;
    dragRef.current = { i, sx: e.clientX, sy: e.clientY, moved: false };
  };

  /** Container pointermove. Returns true while a node drag is in progress (skip panning). */
  const moveDrag = (e: React.PointerEvent<Element>): boolean => {
    const d = dragRef.current;
    const sim = simRef.current;
    if (!d || !sim) return false;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return true;
    const pt = toSvgPoint(e.clientX, e.clientY);
    if (!pt) return true;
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
    return true;
  };

  /** Container pointerup/cancel: release the node and let the graph settle. */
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

  /** True (once) if the click that follows a drag should be ignored. */
  const takeSuppressedClick = () => {
    const v = suppressClickRef.current;
    suppressClickRef.current = false;
    return v;
  };

  return { positions, svgRef, restart, reheat, startDrag, moveDrag, endDrag, takeSuppressedClick };
}

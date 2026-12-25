"use client";
// Connection points (P1.11): with the arrow/line tool, or while dragging an arrow end, dots appear on
// the sides of nearby shapes and on the ends of nearby lines/arrows. An arrow end dropped near a dot snaps onto it and stays attached:
// when the shape moves, resizes or rotates, the end follows. Drag the end away to detach.
// Stored on the arrow as customData.connect, so it is saved and shared with the board.
// Elbow arrows are left alone: Excalidraw already snaps them to side middles.
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useRef } from "react";
import {
  ARROWHEAD_GAP,
  type Connections,
  connectionFor,
  endpoint,
  isConnectable,
  moveEndpoint,
  nearestTarget,
  readConnections,
  resolveTarget,
  SNAP_PX,
  targetsOf,
} from "../../../lib/connectors.ts";

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");
type Linear = Extract<ExcalidrawElement, { type: "arrow" | "line" }>;

const ENDS = ["start", "end"] as const;
const NEAR_PX = 48; // dots show on shapes within this distance of the pointer

/** arrowhead ends stop just outside the outline; plain ends touch it */
const gapFor = (el: Linear, end: "start" | "end") =>
  el.type === "arrow" && (end === "start" ? el.startArrowhead : el.endArrowhead)
    ? ARROWHEAD_GAP
    : 0;

const isSnappable = (e: ExcalidrawElement): e is Linear =>
  !e.isDeleted &&
  (e.type === "arrow" || e.type === "line") &&
  !(e.type === "arrow" && "elbowed" in e && e.elbowed) &&
  e.points.length >= 2;

export function ConnectionPoints({
  api,
  mod,
}: {
  api: ExcalidrawImperativeAPI;
  mod: ExcalidrawModule;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let pointer: { x: number; y: number } | null = null; // client coords
    let down = false;
    let frame = 0;
    // linear elements touched during this pointer session: id -> version at pointerdown
    let session = new Map<string, number>();

    const toScene = (cx: number, cy: number) => {
      const s = api.getAppState();
      return {
        x: (cx - s.offsetLeft) / s.zoom.value - s.scrollX,
        y: (cy - s.offsetTop) / s.zoom.value - s.scrollY,
      };
    };

    const draggingLinear = () => {
      const s = api.getAppState();
      const n = s.newElement;
      if (n && isSnappable(n as ExcalidrawElement)) return n.id;
      if (down && s.selectedLinearElement?.isDragging) return s.selectedLinearElement.elementId;
      return null;
    };

    const shouldShow = () => {
      const s = api.getAppState();
      if (s.viewModeEnabled) return false;
      return s.activeTool.type === "arrow" || s.activeTool.type === "line" || !!draggingLinear();
    };

    // ---- drawing the dots ----
    let cachedRect = canvas.getBoundingClientRect();
    const updateRect = () => {
      cachedRect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(cachedRect.width * dpr);
      const h = Math.round(cachedRect.height * dpr);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
    };
    const ro = new ResizeObserver(updateRect);
    ro.observe(canvas);
    window.addEventListener("scroll", updateRect, { passive: true });
    updateRect();

    const draw = () => {
      frame = 0;
      const rect = cachedRect;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);
      if (!pointer || !shouldShow()) return;

      const s = api.getAppState();
      const z = s.zoom.value;
      const p = toScene(pointer.x, pointer.y);
      const near = NEAR_PX / z;
      const skip = draggingLinear();
      const close = (q: { x: number; y: number }) => Math.hypot(q.x - p.x, q.y - p.y) < near;
      const candidates = api.getSceneElements().filter((e) => {
        if (e.id === skip) return false;
        if (isConnectable(e))
          return (
            p.x > Math.min(e.x, e.x + e.width) - near &&
            p.x < Math.max(e.x, e.x + e.width) + near &&
            p.y > Math.min(e.y, e.y + e.height) - near &&
            p.y < Math.max(e.y, e.y + e.height) + near
          );
        return targetsOf(e).some(close); // a line: only when one of its ends is near
      });
      const hot = nearestTarget(candidates, p, SNAP_PX / z);
      const dark = s.theme === "dark";
      const toScreen = (x: number, y: number) => [
        (x + s.scrollX) * z + s.offsetLeft - rect.left,
        (y + s.scrollY) * z + s.offsetTop - rect.top,
      ];
      for (const el of candidates) {
        for (const c of targetsOf(el)) {
          const [sx, sy] = toScreen(c.x, c.y) as [number, number];
          const isHot = hot && hot.id === el.id && hot.x === c.x && hot.y === c.y;
          ctx.beginPath();
          ctx.arc(sx, sy, isHot ? 7 : 4.5, 0, Math.PI * 2);
          ctx.fillStyle = isHot ? "#6965db" : dark ? "#232329" : "#ffffff";
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = dark ? "#a8a5ff" : "#6965db";
          ctx.stroke();
        }
      }
    };
    const requestDraw = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };

    // ---- applying changes ----
    // joined lines update each other through onChange; cap a runaway chain/cycle per frame
    let burst = 0;
    const write = (changed: Map<string, ExcalidrawElement>) => {
      if (changed.size === 0) return;
      if (burst === 0) requestAnimationFrame(() => (burst = 0));
      if (++burst > 20) return;
      api.updateScene({
        elements: api.getSceneElementsIncludingDeleted().map((e) => changed.get(e.id) ?? e),
        // derived from other edits: undo of those edits re-derives these
        captureUpdate: mod.CaptureUpdateAction.NEVER,
      });
    };

    /** after a drag: attach each touched end to the dot it was dropped on, or detach it */
    const snapTouched = () => {
      const all = api.getSceneElements();
      const z = api.getAppState().zoom.value;
      const changed = new Map<string, ExcalidrawElement>();
      for (const [id, version] of session) {
        const el = all.find((e) => e.id === id);
        if (!el || !isSnappable(el) || el.version === version) continue;
        let geo: ReturnType<typeof moveEndpoint> | null = null;
        const connect: Connections = {};
        for (const end of ENDS) {
          const cur = geo ? { ...el, ...geo } : el;
          const hit = nearestTarget(all, endpoint(cur, end), SNAP_PX / z, el.id);
          if (!hit) continue;
          const want = resolveTarget(
            all.find((e) => e.id === hit.id),
            hit,
            gapFor(el, end),
          );
          if (!want) continue;
          connect[end] = connectionFor(hit);
          geo = moveEndpoint(cur, end, want);
        }
        const before = readConnections(el.customData);
        if (!geo && !before.start && !before.end) continue;
        changed.set(
          id,
          mod.newElementWith(el, {
            ...(geo ?? {}),
            customData: { ...el.customData, connect },
          } as never),
        );
      }
      write(changed);
    };

    /** keep attached ends on their dots when shapes move, resize, rotate or disappear */
    const follow = () => {
      const s = api.getAppState();
      const all = api.getSceneElements();
      const byId = new Map(all.map((e) => [e.id, e]));
      const changed = new Map<string, ExcalidrawElement>();
      for (const el of all) {
        if (!isSnappable(el)) continue;
        const connect = readConnections(el.customData);
        if (!connect.start && !connect.end) continue;
        if (down && (s.selectedElementIds[el.id] || draggingLinear() === el.id)) continue;
        let cur: Linear = el;
        let dirty = false;
        const next: Connections = { ...connect };
        for (const end of ENDS) {
          const c = connect[end];
          if (!c) continue;
          const want = resolveTarget(byId.get(c.id), c, gapFor(el, end));
          if (!want) {
            delete next[end]; // the target is gone: leave the end where it is
            dirty = true;
            continue;
          }
          const have = endpoint(cur, end);
          if (Math.abs(want.x - have.x) + Math.abs(want.y - have.y) > 0.5) {
            cur = { ...cur, ...moveEndpoint(cur, end, want) } as Linear;
            dirty = true;
          }
        }
        if (dirty) {
          const { x, y, points, width, height } = cur;
          const updated = mod.newElementWith(el, {
            x,
            y,
            points,
            width,
            height,
            customData: { ...el.customData, connect: next },
          } as never);
          changed.set(el.id, updated);
          byId.set(el.id, updated); // lines joined to this one see its new position
        }
      }
      write(changed);
    };

    // ---- events ----
    const onPointerMove = (e: PointerEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
      if (down) {
        const id = draggingLinear();
        if (id && !session.has(id)) session.set(id, -1); // new element: always evaluate
      }
      requestDraw();
    };
    const onPointerDown = (e: PointerEvent) => {
      down = true;
      pointer = { x: e.clientX, y: e.clientY };
      session = new Map();
      // whatever is selected may get dragged; remember versions to see what changed
      setTimeout(() => {
        const s = api.getAppState();
        for (const el of api.getSceneElements())
          if (isSnappable(el) && s.selectedElementIds[el.id]) session.set(el.id, el.version);
        const id = draggingLinear();
        if (id && !session.has(id)) session.set(id, -1);
      }, 0);
    };
    const onPointerUp = () => {
      if (!down) return;
      down = false;
      // let Excalidraw finish its own pointerup (finalize/bind/select) first
      setTimeout(() => {
        snapTouched();
        follow();
        requestDraw();
      }, 0);
    };

    window.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
    window.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    window.addEventListener("pointerup", onPointerUp, { capture: true, passive: true });
    const unsubscribe = api.onChange(() => {
      follow();
      requestDraw();
    });

    return () => {
      unsubscribe();
      ro.disconnect();
      window.removeEventListener("scroll", updateRect);
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onPointerMove, { capture: true });
      window.removeEventListener("pointerdown", onPointerDown, { capture: true });
      window.removeEventListener("pointerup", onPointerUp, { capture: true });
    };
  }, [api, mod]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      data-testid="connection-points"
      className="pointer-events-none absolute inset-0 z-[3] h-full w-full"
    />
  );
}

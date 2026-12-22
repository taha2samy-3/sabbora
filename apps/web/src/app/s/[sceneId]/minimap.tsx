"use client";
// Minimap: a live miniature of the whole drawing, with the visible area outlined.
// Click or drag on it to move the view. Follows the editor's theme and hides in zen mode.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useRef, useState } from "react";

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");
type Rect = { x: number; y: number; w: number; h: number };

const W = 220;
const H = 150;
const PAD = 8; // px inside the minimap
const REDRAW_CONTENT_MS = 600;
const STORAGE_KEY = "sabbora.minimap";
// the same filter Excalidraw applies to its canvas in dark mode, so the map matches the board
const DARK_FILTER = "invert(93%) hue-rotate(180deg)";
const scheduleIdle = (cb: () => void) => {
  const ric = (
    window as unknown as {
      requestIdleCallback?: (fn: () => void, o?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  if (ric) return ric(cb, { timeout: 1000 });
  return window.setTimeout(cb, 16);
};

/** world rect → minimap px mapping that fits `world` centered in the minimap */
const fitWorld = (world: Rect) => {
  const scale = Math.min((W - PAD * 2) / world.w, (H - PAD * 2) / world.h);
  const ox = (W - world.w * scale) / 2 - world.x * scale;
  const oy = (H - world.h * scale) / 2 - world.y * scale;
  return { scale, ox, oy };
};

export function Minimap({ api, mod }: { api: ExcalidrawImperativeAPI; mod: ExcalidrawModule }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [open, setOpen] = useState(true);
  const [dark, setDark] = useState(api.getAppState().theme === "dark");
  const [zen, setZen] = useState(api.getAppState().zenModeEnabled);

  useEffect(() => {
    setOpen(localStorage.getItem(STORAGE_KEY) !== "closed");
  }, []);

  // theme + zen mode, kept in React state for styling (only when changed)
  useEffect(
    () =>
      api.onChange((_elements, appState) => {
        const nextDark = appState.theme === "dark";
        const nextZen = appState.zenModeEnabled;
        setDark((prev) => (prev === nextDark ? prev : nextDark));
        setZen((prev) => (prev === nextZen ? prev : nextZen));
      }),
    [api],
  );

  useEffect(() => {
    if (!open || zen) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = W * dpr;
    canvas.height = H * dpr;

    let content: { image: HTMLCanvasElement; bounds: Rect } | null = null;
    let contentKey = "";
    let contentTimer: ReturnType<typeof setTimeout> | null = null;
    let frame = 0;
    let frozen: ReturnType<typeof fitWorld> | null = null; // mapping held still while dragging
    let disposed = false;

    const viewport = (): Rect => {
      const s = api.getAppState();
      const z = s.zoom.value;
      return { x: -s.scrollX, y: -s.scrollY, w: s.width / z, h: s.height / z };
    };

    /** the drawing plus a margin: the map always shows all of it, and never moves while panning */
    const framed = (b: Rect): Rect => {
      const m = Math.max(b.w, b.h) * 0.08 + 20;
      return { x: b.x - m, y: b.y - m, w: b.w + m * 2, h: b.h + m * 2 };
    };
    /** an empty board frames the current view */
    const mapping = () => {
      if (frozen) return frozen;
      return fitWorld(content ? framed(content.bounds) : viewport());
    };

    const draw = () => {
      frame = 0;
      const { scale, ox, oy } = mapping();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = api.getAppState().viewBackgroundColor || "#ffffff";
      ctx.fillRect(0, 0, W, H);
      if (content) {
        const b = content.bounds;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(content.image, ox + b.x * scale, oy + b.y * scale, b.w * scale, b.h * scale);
      }
      // where you are: outline the visible area; if it's off the map, point to it from the edge
      const vp = viewport();
      const r = { x: ox + vp.x * scale, y: oy + vp.y * scale, w: vp.w * scale, h: vp.h * scale };
      ctx.strokeStyle = "#6965db";
      ctx.fillStyle = "#6965db";
      const visible = r.x < W && r.x + r.w > 0 && r.y < H && r.y + r.h > 0;
      if (visible) {
        ctx.globalAlpha = 0.08;
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        return;
      }
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const ex = Math.min(Math.max(cx, 8), W - 8);
      const ey = Math.min(Math.max(cy, 8), H - 8);
      const angle = Math.atan2(cy - H / 2, cx - W / 2);
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(-5, -5);
      ctx.lineTo(-2, 0);
      ctx.lineTo(-5, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    const requestDraw = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };

    // re-rendering the miniature decodes every image again (big Markdown blocks are heavy), so
    // it waits while the pointer is down on the board: dragging stays smooth, the map catches up
    let pressed = false;
    let pendingAfterUp = false;
    const onBoardDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === "CANVAS" && e.target !== canvas)
        pressed = true;
    };
    const onBoardUp = () => {
      pressed = false;
      if (pendingAfterUp) {
        pendingAfterUp = false;
        contentTimer ??= setTimeout(
          () => renderContent().catch((err) => console.warn("[minimap]", err)),
          0,
        );
      }
    };

    const renderContent = async () => {
      contentTimer = null;
      if (pressed) {
        pendingAfterUp = true;
        return;
      }
      const elements = api.getSceneElements();
      if (elements.length === 0) {
        content = null;
        requestDraw();
        return;
      }
      const [minX, minY, maxX, maxY] = mod.getCommonBounds(elements);
      if (maxX - minX <= 0 && maxY - minY <= 0) return; // a shape still being drawn
      const bounds = { x: minX, y: minY, w: maxX - minX || 1, h: maxY - minY || 1 };
      // thicken outlines so the miniature reads like a thumbnail (~1.6px on the map); freehand
      // strokes are filled shapes whose width scales the whole stroke, so they keep theirs
      const minStroke = 1.6 / fitWorld(framed(bounds)).scale;
      const image = await mod.exportToCanvas({
        elements: elements.map((e) =>
          e.strokeWidth < minStroke && e.type !== "text" && e.type !== "freedraw"
            ? { ...e, strokeWidth: minStroke }
            : e,
        ),
        // drawn light; dark mode is applied to the whole map with the editor's own filter
        appState: { ...api.getAppState(), exportBackground: false, exportWithDarkMode: false },
        files: api.getFiles(),
        exportPadding: 0,
        maxWidthOrHeight: Math.ceil(Math.max(W, H) * dpr * 2),
      });
      if (disposed || image.width === 0 || image.height === 0) return;
      content = { image, bounds };
      requestDraw();
    };

    const onChange = () => {
      const s = api.getAppState();
      const key = `${mod.hashElementsVersion(api.getSceneElements())}|${Object.keys(api.getFiles()).length}|${s.viewBackgroundColor}`;
      if (key !== contentKey) {
        contentKey = key;
        if (contentTimer) clearTimeout(contentTimer);
        contentTimer = setTimeout(
          () => scheduleIdle(() => renderContent().catch((err) => console.warn("[minimap]", err))),
          content ? REDRAW_CONTENT_MS : 0,
        );
      }
      requestDraw();
    };

    // pointer: center the view on the clicked point, follow while dragging
    const panTo = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const { scale, ox, oy } = mapping();
      const wx = (e.clientX - rect.left - ox) / scale;
      const wy = (e.clientY - rect.top - oy) / scale;
      const vp = viewport();
      api.updateScene({
        appState: { scrollX: -(wx - vp.w / 2), scrollY: -(wy - vp.h / 2) },
        captureUpdate: mod.CaptureUpdateAction.NEVER,
      });
    };
    const onDown = (e: PointerEvent) => {
      frozen = mapping();
      canvas.setPointerCapture(e.pointerId);
      panTo(e);
    };
    const onMove = (e: PointerEvent) => {
      if (frozen) panTo(e);
    };
    const onUp = () => {
      frozen = null;
      requestDraw();
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    const unsubscribe = api.onChange(onChange);
    onChange();
    window.addEventListener("pointerdown", onBoardDown, true);
    window.addEventListener("pointerup", onBoardUp, true);
    window.addEventListener("pointercancel", onBoardUp, true);

    return () => {
      disposed = true;
      unsubscribe();
      window.removeEventListener("pointerdown", onBoardDown, true);
      window.removeEventListener("pointerup", onBoardUp, true);
      window.removeEventListener("pointercancel", onBoardUp, true);
      if (contentTimer) clearTimeout(contentTimer);
      if (frame) cancelAnimationFrame(frame);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
    };
  }, [api, mod, open, zen]);

  if (zen) return null;

  const toggle = () => {
    localStorage.setItem(STORAGE_KEY, open ? "closed" : "open");
    setOpen(!open);
  };

  return (
    <div className="pointer-events-none absolute bottom-16 left-4 z-10 hidden flex-col items-start gap-1 sm:flex">
      {open && (
        <canvas
          ref={canvasRef}
          data-testid="minimap"
          data-theme={dark ? "dark" : "light"}
          aria-label="Board minimap. Click to move the view"
          style={{ width: W, height: H, filter: dark ? DARK_FILTER : undefined }}
          className="pointer-events-auto cursor-pointer rounded-lg border border-stone-300 shadow-md"
        />
      )}
      <button
        type="button"
        onClick={toggle}
        aria-pressed={open}
        className={`pointer-events-auto rounded-md border px-2 py-0.5 text-xs shadow-sm ${
          dark
            ? "border-stone-700 bg-stone-800 text-stone-200 hover:bg-stone-700"
            : "border-stone-200 bg-surface text-stone-600 hover:bg-stone-100"
        }`}
      >
        {open ? "Hide map" : "Map"}
      </button>
    </div>
  );
}

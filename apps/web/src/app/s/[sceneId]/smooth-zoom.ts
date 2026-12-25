"use client";
// Zoom buttons and shortcuts without re-drawing every element at every step (BUG-9 follow-up).
// Excalidraw keeps each element's drawing in a canvas cache; a zoom change throws it away, and a
// big Markdown block (an SVG with its fonts) takes ~200ms to draw again on a slow machine.
// Wheel and pinch zoom already set `shouldCacheIgnoreZoom` (the cached drawing is scaled) and
// draw once when the zoom settles. We do the same for the zoom buttons and keyboard shortcuts.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

const SETTLE_MS = 350;

/** the zoom shortcuts of Excalidraw 0.18 (actionZoomIn/Out, resetZoom, zoomToFit…) */
const isZoomKey = (e: KeyboardEvent) => {
  const mod = e.ctrlKey || e.metaKey;
  if (["Equal", "NumpadAdd", "Minus", "NumpadSubtract", "Digit0", "Numpad0"].includes(e.code))
    return mod || e.shiftKey;
  return ["Digit1", "Digit2", "Digit3"].includes(e.code) && e.shiftKey && !mod && !e.altKey;
};

export function smoothZoom(api: ExcalidrawImperativeAPI) {
  let timer = 0;
  let mine = false;
  const hold = () => {
    // Empty boards have nothing expensive to rasterize; avoid a redundant scene update on click.
    if (!api.getSceneElements().length) return;
    if (!api.getAppState().shouldCacheIgnoreZoom) {
      // set before Excalidraw handles the event, so this very step uses the cached drawing
      api.updateScene({ appState: { shouldCacheIgnoreZoom: true } });
      mine = true;
    }
    if (!mine) return; // a wheel/pinch zoom: Excalidraw resets it itself
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      mine = false;
      api.updateScene({ appState: { shouldCacheIgnoreZoom: false } }); // one sharp re-draw
    }, SETTLE_MS);
  };
  const onPointer = (e: PointerEvent) => {
    if ((e.target as HTMLElement | null)?.closest?.(".excalidraw .zoom-button")) hold();
  };
  const onKey = (e: KeyboardEvent) => {
    if (
      isZoomKey(e) &&
      !(e.target as HTMLElement | null)?.closest?.("input,textarea,[contenteditable]")
    )
      hold();
  };
  window.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("keydown", onKey, true);
  return () => {
    clearTimeout(timer);
    window.removeEventListener("pointerdown", onPointer, true);
    window.removeEventListener("keydown", onKey, true);
    if (mine) api.updateScene({ appState: { shouldCacheIgnoreZoom: false } });
  };
}

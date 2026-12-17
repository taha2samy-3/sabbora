// Editor side of links to board objects (P1.16): name an element, jump to it, pick one by clicking.
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

/** a short human name for an element: "Rectangle", "Text: Plan…" */
export function elementLabel(e: ExcalidrawElement | undefined): string {
  if (!e) return "Deleted element";
  const cd = e.customData as { kind?: string; source?: string } | undefined;
  const snippet = (s: string) => {
    const line = s.split("\n").find((l) => l.trim()) ?? "";
    const clean = line.replace(/^[#>*\-\s[\]x]+/, "").trim();
    return clean.length > 24 ? `${clean.slice(0, 24)}…` : clean;
  };
  if (cd?.kind === "rich-block" && cd.source) return `Markdown: ${snippet(cd.source)}`;
  if (e.type === "text") return `Text: ${snippet(e.originalText || e.text)}`;
  return e.type.charAt(0).toUpperCase() + e.type.slice(1);
}

/** select the element and bring it into view; false if it no longer exists */
export function goToElement(api: ExcalidrawImperativeAPI, id: string): boolean {
  const e = api.getSceneElements().find((x) => x.id === id);
  if (!e) {
    api.setToast({ message: "That object was deleted", duration: 3000, closable: true });
    return false;
  }
  api.updateScene({ appState: { selectedElementIds: { [id]: true } } });
  api.scrollToContent(e, { animate: true, fitToViewport: false });
  flashElement(api, e);
  return true;
}

const FLASH_MS = 1400;

/** a short pulse around an element, so the eye finds it after a jump (P2.6) */
export function flashElement(api: ExcalidrawImperativeAPI, e: ExcalidrawElement) {
  if (typeof document === "undefined") return;
  document.querySelector("[data-testid=element-flash]")?.remove();
  const ring = document.createElement("div");
  ring.dataset.testid = "element-flash";
  ring.dataset.elementId = e.id;
  ring.style.cssText =
    "position:fixed;pointer-events:none;z-index:40;border:3px solid #6965db;border-radius:10px;" +
    "box-shadow:0 0 0 6px rgba(105,101,219,.25);transition:opacity .3s";
  document.body.append(ring);
  const start = performance.now();
  const tick = (now: number) => {
    if (!ring.isConnected) return;
    const s = api.getAppState();
    const z = s.zoom.value;
    const pad = 8;
    const x0 = Math.min(e.x, e.x + e.width);
    const y0 = Math.min(e.y, e.y + e.height);
    ring.style.left = `${(x0 + s.scrollX) * z + s.offsetLeft - pad}px`;
    ring.style.top = `${(y0 + s.scrollY) * z + s.offsetTop - pad}px`;
    ring.style.width = `${Math.abs(e.width) * z + pad * 2}px`;
    ring.style.height = `${Math.abs(e.height) * z + pad * 2}px`;
    const t = now - start;
    if (t > FLASH_MS - 300) ring.style.opacity = "0";
    if (t < FLASH_MS) requestAnimationFrame(tick);
    else ring.remove();
  };
  requestAnimationFrame(tick);
}

/** the topmost element under a screen point (rotation included) */
export function elementAt(api: ExcalidrawImperativeAPI, clientX: number, clientY: number) {
  const s = api.getAppState();
  const x = (clientX - s.offsetLeft) / s.zoom.value - s.scrollX;
  const y = (clientY - s.offsetTop) / s.zoom.value - s.scrollY;
  const all = api.getSceneElements();
  for (let i = all.length - 1; i >= 0; i--) {
    const e = all[i] as ExcalidrawElement;
    const cx = e.x + e.width / 2;
    const cy = e.y + e.height / 2;
    const cos = Math.cos(-e.angle);
    const sin = Math.sin(-e.angle);
    const lx = cx + (x - cx) * cos - (y - cy) * sin;
    const ly = cy + (x - cx) * sin + (y - cy) * cos;
    const pad = 6 / s.zoom.value; // thin lines are hard to hit exactly
    if (
      lx >= Math.min(e.x, e.x + e.width) - pad &&
      lx <= Math.max(e.x, e.x + e.width) + pad &&
      ly >= Math.min(e.y, e.y + e.height) - pad &&
      ly <= Math.max(e.y, e.y + e.height) + pad
    )
      return e;
  }
  return null;
}

/**
 * Pick mode: the next click on the canvas chooses an element (Excalidraw doesn't see that click).
 * Esc or a click on empty canvas cancels. Returns a function that cancels.
 */
export function pickElement(
  api: ExcalidrawImperativeAPI,
  onPick: (e: ExcalidrawElement | null) => void,
): () => void {
  document.body.dataset.picking = "true";
  const done = (e: ExcalidrawElement | null) => {
    cleanup();
    onPick(e);
  };
  const onDown = (ev: PointerEvent) => {
    if ((ev.target as HTMLElement | null)?.tagName !== "CANVAS") return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    done(elementAt(api, ev.clientX, ev.clientY));
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    done(null);
  };
  const cleanup = () => {
    delete document.body.dataset.picking;
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("keydown", onKey, true);
  };
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("keydown", onKey, true);
  return cleanup;
}

/** insert `text` into a textarea at its caret; returns the new value and caret */
export function insertAtCaret(el: HTMLTextAreaElement | null, value: string, text: string) {
  const start = el?.selectionStart ?? value.length;
  const end = el?.selectionEnd ?? value.length;
  return { value: value.slice(0, start) + text + value.slice(end), caret: start + text.length };
}

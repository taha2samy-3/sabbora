"use client";
// Sticky notes (plan 0001): a toolbar tool (N) that drops a square colored note with the date in
// its corner and starts typing in it right away. A note is plain Excalidraw: a filled rectangle
// whose text is bound to it, grouped with a small date text, so it exports, syncs and works over
// MCP like any shape. Double-clicking a note types in it straight away; Excalidraw would first
// enter the group instead.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");
type El = ReturnType<ExcalidrawImperativeAPI["getSceneElements"]>[number];

const TOOL = { type: "custom", customType: "sticky" } as const;
export const STICKY_SIZE = 200;
/** Excalidraw's light palette; dark mode darkens them like the rest of the board */
export const STICKY_COLORS = ["#ffec99", "#ffc9c9", "#b2f2bb", "#a5d8ff", "#eebefa"] as const;
const REDISPATCHED = "sabStickyEdit";

const isSticky = (e: El | undefined): boolean =>
  !!e &&
  e.type === "rectangle" &&
  (e.customData as { sabbora?: { kind?: string } } | undefined)?.sabbora?.kind === "sticky";

/** the elements of a new note at scene point x,y (its top-left corner) */
export function stickyElements(
  mod: ExcalidrawModule,
  at: { x: number; y: number },
  opts: { color: string; date: string; fontFamily?: number },
) {
  const group = Math.random().toString(36).slice(2, 12);
  const [rect, date] = mod.convertToExcalidrawElements([
    {
      type: "rectangle",
      x: at.x,
      y: at.y,
      width: STICKY_SIZE,
      height: STICKY_SIZE,
      backgroundColor: opts.color,
      strokeColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 1,
      roughness: 0,
      roundness: null,
      groupIds: [group],
      customData: { sabbora: { kind: "sticky" } },
    },
    {
      type: "text",
      x: at.x,
      y: at.y,
      text: opts.date,
      fontSize: 14,
      fontFamily: opts.fontFamily ?? 5,
      strokeColor: "#495057",
      opacity: 80,
      groupIds: [group],
      customData: { sabbora: { kind: "sticky-date" } },
    },
  ] as never) as El[];
  if (!rect || !date) return [];
  // right-aligned in a wide box: the width measured now may be off until the font has loaded
  const pad = 12;
  const width = 96;
  return [
    rect,
    {
      ...date,
      textAlign: "right",
      width,
      x: at.x + STICKY_SIZE - width - pad,
      y: at.y + STICKY_SIZE - date.height - pad,
    } as El,
  ];
}

export function StickyNotes({ api, mod }: { api: ExcalidrawImperativeAPI; mod: ExcalidrawModule }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [toolOn, setToolOn] = useState(false);

  useEffect(() => {
    // the button sits after our Markdown tool (or after Text), re-attached if the toolbar re-renders
    let mine: HTMLElement | null = null;
    const mount = () => {
      const after =
        document.querySelector<HTMLElement>('[data-sabbora-tool="markdown"]') ??
        document.querySelector('[data-testid="toolbar-text"]')?.closest("label");
      if (!after) return;
      if (mine && after.nextElementSibling === mine) return;
      mine ??= document.createElement("span");
      mine.dataset.sabboraTool = "sticky";
      mine.style.display = "contents";
      after.after(mine);
      setSlot(mine);
    };
    let frame = 0;
    const unsubscribe = api.onChange(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const t = api.getAppState().activeTool;
        setToolOn(t.type === "custom" && t.customType === TOOL.customType);
        mount();
      });
    });
    mount();

    const toScene = (e: MouseEvent) => {
      const s = api.getAppState();
      return {
        x: (e.clientX - s.offsetLeft) / s.zoom.value - s.scrollX,
        y: (e.clientY - s.offsetTop) / s.zoom.value - s.scrollY,
      };
    };
    const toClient = (x: number, y: number) => {
      const s = api.getAppState();
      return {
        clientX: (x + s.scrollX) * s.zoom.value + s.offsetLeft,
        clientY: (y + s.scrollY) * s.zoom.value + s.offsetTop,
      };
    };
    const onCanvas = (e: Event) => (e.target as HTMLElement | null)?.tagName === "CANVAS";
    const canvas = () =>
      document.querySelector<HTMLCanvasElement>(".excalidraw canvas.interactive");

    /** select the note inside its group, then let Excalidraw's own double-click start the text */
    const editSticky = (rect: El) => {
      const group = rect.groupIds.at(-1);
      api.updateScene({
        appState: {
          editingGroupId: group ?? null,
          selectedGroupIds: {},
          selectedElementIds: { [rect.id]: true },
        } as never,
        captureUpdate: mod.CaptureUpdateAction.NEVER,
      });
      requestAnimationFrame(() => {
        const target = canvas();
        if (!target) return;
        const at = toClient(rect.x + rect.width / 2, rect.y + rect.height / 2);
        const ev = new MouseEvent("dblclick", { bubbles: true, cancelable: true, ...at });
        (ev as unknown as Record<string, boolean>)[REDISPATCHED] = true;
        target.dispatchEvent(ev);
      });
    };

    const stickyAt = (e: MouseEvent) => {
      const p = toScene(e);
      const all = api.getSceneElements();
      const byId = new Map(all.map((x) => [x.id, x]));
      for (let i = all.length - 1; i >= 0; i--) {
        const el = all[i] as El;
        // the note itself, its text or its date
        const host = isSticky(el)
          ? el
          : el.type === "text" && el.containerId
            ? byId.get(el.containerId)
            : el.groupIds.length
              ? all.find((x) => isSticky(x) && x.groupIds.at(-1) === el.groupIds.at(-1))
              : undefined;
        if (!host || !isSticky(host)) continue;
        if (
          p.x >= host.x &&
          p.x <= host.x + host.width &&
          p.y >= host.y &&
          p.y <= host.y + host.height
        )
          return host;
      }
      return undefined;
    };

    const onPointerDown = (e: PointerEvent) => {
      const s = api.getAppState();
      if (
        !onCanvas(e) ||
        s.activeTool.type !== "custom" ||
        s.activeTool.customType !== TOOL.customType
      )
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (s.viewModeEnabled) return;
      const p = toScene(e);
      const added = stickyElements(
        mod,
        { x: p.x - STICKY_SIZE / 2, y: p.y - STICKY_SIZE / 2 },
        {
          color: STICKY_COLORS[0],
          date: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
          fontFamily: s.currentItemFontFamily,
        },
      );
      const rect = added[0];
      if (!rect) return;
      api.setActiveTool({ type: "selection" });
      api.updateScene({
        // restore gives the new elements valid fractional indices after the existing ones
        elements: mod.restoreElements(
          [...api.getSceneElementsIncludingDeleted(), ...added] as never,
          null,
        ),
        captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
      });
      editSticky(rect);
    };

    const onDblClick = (e: MouseEvent) => {
      if ((e as unknown as Record<string, boolean>)[REDISPATCHED]) return;
      const s = api.getAppState();
      if (!onCanvas(e) || s.viewModeEnabled || s.editingTextElement) return;
      const rect = stickyAt(e);
      if (!rect || s.editingGroupId === rect.groupIds.at(-1)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      editSticky(rect);
    };

    // N picks the tool, like Excalidraw's own one-letter shortcuts
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "KeyN" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if ((e.target as HTMLElement | null)?.closest("input,textarea,[contenteditable]")) return;
      const s = api.getAppState();
      if (s.editingTextElement || s.viewModeEnabled) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      api.setActiveTool(TOOL);
    };

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("dblclick", onDblClick, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      unsubscribe();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("dblclick", onDblClick, true);
      window.removeEventListener("keydown", onKeyDown, true);
      mine?.remove();
      setSlot(null);
    };
  }, [api, mod]);

  if (!slot) return null;
  return createPortal(
    <label className="ToolIcon Shape ToolIcon_size_medium" title="Sticky note — N">
      <input
        type="radio"
        name="sabbora-sticky-tool"
        aria-label="Sticky note"
        data-testid="toolbar-sticky"
        className="ToolIcon_type_radio ToolIcon_size_medium"
        checked={toolOn}
        onChange={() => api.setActiveTool(TOOL)}
        onClick={() => toolOn && api.setActiveTool({ type: "selection" })}
      />
      <div className="ToolIcon__icon" aria-hidden>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <title>Sticky note</title>
          <path d="M4.5 4.5h15v10l-5 5h-10z" />
          <path d="M14.5 19.5v-5h5M8 9h8M8 12.5h4" />
        </svg>
      </div>
      <span className="ToolIcon__keybinding">N</span>
    </label>,
    slot,
  );
}

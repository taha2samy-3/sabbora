"use client";
// Sticky notes (plan 0001): a toolbar tool (N) that drops a square colored note with the date in
// its corner and starts typing in it right away. A note is plain Excalidraw: a filled rectangle
// whose text is bound to it, grouped with a small date text, so it exports, syncs and works over
// MCP like any shape. Double-clicking a note types in it straight away; Excalidraw would first
// enter the group instead. Its background is its note level (sticky-core.ts), and a sticky pinned
// from a board note shows that note: double-click opens the note.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { DEFAULT_STICKY_FILL, fitText } from "../../../lib/sticky-core.ts";

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");
type El = ReturnType<ExcalidrawImperativeAPI["getSceneElements"]>[number];

const TOOL = { type: "custom", customType: "sticky" } as const;
export const STICKY_SIZE = 200;
const REDISPATCHED = "sabStickyEdit";
/** a linked sticky asks the notes panel to open its note (plan 0001: one kind of note, two views) */
export const OPEN_NOTE_EVENT = "sab:open-note";

type StickyData = { kind?: string; noteId?: string | null };
const stickyData = (e: El | undefined) =>
  (e?.customData as { sabbora?: StickyData } | undefined)?.sabbora;

export const isSticky = (e: El | undefined): boolean =>
  !!e && e.type === "rectangle" && stickyData(e)?.kind === "sticky";
/** the board note a sticky shows, if it was pinned from one */
export const stickyNoteId = (e: El | undefined) => stickyData(e)?.noteId ?? null;
/** the text typed on a sticky (its bound text) */
export function stickyText(all: readonly El[], rect: El) {
  const t = all.find((e) => e.type === "text" && e.containerId === rect.id && !e.isDeleted);
  return t ? ((t as unknown as { originalText?: string; text?: string }).originalText ?? "") : "";
}

let ctx: CanvasRenderingContext2D | null = null;
/**
 * The text wrapped to fit inside a sticky, and the font size that fits. Excalidraw only wraps text
 * a person types, so text we write (from a note) is wrapped here with the board's own font.
 */
export function fitStickyText(mod: ExcalidrawModule, text: string, fontFamily: number) {
  ctx ??= document.createElement("canvas").getContext("2d");
  const name =
    Object.entries(mod.FONT_FAMILY).find(([, id]) => id === fontFamily)?.[0] ?? "Excalifont";
  const measure = (line: string, size: number) => {
    if (!ctx) return line.length * size * 0.55;
    ctx.font = `${size}px "${name}", "Segoe UI Emoji"`;
    return ctx.measureText(line).width;
  };
  // Excalidraw keeps 5px inside a container's edges; leave room for the date at the bottom
  const fit = fitText(text, measure, { width: STICKY_SIZE - 24, height: STICKY_SIZE - 56 });
  const lines = fit.text.split("\n");
  return {
    ...fit,
    width: Math.ceil(Math.max(...lines.map((l) => measure(l, fit.size)), 1)),
    /** lines × size × Excalidraw's line height (1.25) */
    height: Math.ceil(lines.length * fit.size * 1.25),
  };
}

/** the elements of a new note at scene point x,y (its top-left corner) */
export function stickyElements(
  mod: ExcalidrawModule,
  at: { x: number; y: number },
  opts: {
    fill: string;
    date: string;
    fontFamily?: number;
    text?: string;
    fontSize?: number;
    noteId?: string;
  },
) {
  const group = Math.random().toString(36).slice(2, 12);
  const font = opts.fontFamily ?? 5;
  const made = mod.convertToExcalidrawElements([
    {
      type: "rectangle",
      x: at.x,
      y: at.y,
      width: STICKY_SIZE,
      height: STICKY_SIZE,
      backgroundColor: opts.fill,
      strokeColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 1,
      roughness: 0,
      roundness: null,
      groupIds: [group],
      customData: { sabbora: { kind: "sticky", ...(opts.noteId ? { noteId: opts.noteId } : {}) } },
      ...(opts.text
        ? {
            label: {
              text: opts.text,
              fontSize: opts.fontSize ?? 16,
              fontFamily: font,
              strokeColor: "#1e1e1e",
              groupIds: [group],
            },
          }
        : {}),
    },
    {
      type: "text",
      x: at.x,
      y: at.y,
      text: opts.date,
      fontSize: 14,
      fontFamily: font,
      strokeColor: "#495057",
      opacity: 80,
      groupIds: [group],
      customData: { sabbora: { kind: "sticky-date" } },
    },
  ] as never) as El[];
  const rect = made.find((e) => e.type === "rectangle");
  const date = made.find(
    (e) => (e.customData as { sabbora?: StickyData } | undefined)?.sabbora?.kind === "sticky-date",
  );
  const label = made.find((e) => e.type === "text" && e.containerId);
  if (!rect || !date) return [];
  // right-aligned in a wide box: the width measured now may be off until the font has loaded
  const pad = 12;
  const width = 96;
  return [
    rect,
    ...(label ? [label] : []),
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
          fill: DEFAULT_STICKY_FILL,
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
      if (!rect) return;
      // pinned from a note: the note is what you edit (it rewrites the sticky)
      const noteId = stickyNoteId(rect);
      if (noteId) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.dispatchEvent(new CustomEvent(OPEN_NOTE_EVENT, { detail: { noteId } }));
        return;
      }
      if (s.editingGroupId === rect.groupIds.at(-1)) return;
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

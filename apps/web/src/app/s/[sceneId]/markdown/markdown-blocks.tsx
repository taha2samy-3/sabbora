"use client";
// Markdown text on the board (P1.8, spec 01, ADR 0026).
// A Markdown block is an Excalidraw image (an SVG we render) carrying its source in customData,
// so export, undo, z-order and collaboration work unchanged. This component adds:
//  - a format bar above the selected text: Plain ↔ Markdown, direction, look, Edit
//    (it suggests Markdown when plain text looks like it, but never converts by itself)
//  - an editor for the source (double-click or Enter on a block)
//  - a Markdown tool next to Text in the toolbar: click it, click the board, write
//  - resizing: sides change only the width (text re-flows), top/bottom fix the height
//    (Shift keeps the aspect ratio, the opposite of Excalidraw's image default); "Fit height"
//    goes back to a height that follows the content
//  - reflow when a block is resized, and Ctrl/Cmd+click on links
//    ([label](#el=<id>) links jump to that object)
// Switching is lossless both ways: Plain keeps the Markdown source as its text.
import type {
  ExcalidrawElement,
  ExcalidrawImageElement,
  ExcalidrawTextElement,
  FileId,
} from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { MarkdownEditor } from "@sabbora/rich-blocks/editor";
import type { LinkCompleter } from "@sabbora/rich-blocks/link-complete";
import { looksLikeMarkdown, type TextDirection, toggleTask } from "@sabbora/rich-blocks/markdown";
import { pasteOffer } from "@sabbora/rich-blocks/paste";
import {
  type Hotspot,
  type Look,
  type MarkdownOptions,
  renderMarkdown,
  svgDataUrl,
  svgFileId,
} from "@sabbora/rich-blocks/render";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { uploadBoardImage } from "../../../../lib/board-images.ts";
import { boardLink, elementIdFromHref, parseBoardLink } from "../../../../lib/board-links.ts";
import { goToElement } from "../board-links.ts";
import {
  announceEditing,
  blockLockedBy,
  claimPendingRender,
  releasePendingRender,
} from "../live.ts";
import { isOnScreenProxy, resolveBlockDisplayAsset, stampBlockSvg } from "./render-proxy.ts";

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");

/** [[board]] and @person targets for the editor, from the server's access-checked search (P2.6) */
const completeLinks: LinkCompleter = async (kind, q) => {
  const res = await fetch(`/api/search/targets?kind=${kind}&q=${encodeURIComponent(q)}`);
  if (!res.ok) return [];
  const { results } = (await res.json()) as {
    results: { id: string; label: string; detail: string }[];
  };
  return results.map((r) => ({
    label: r.label,
    detail: r.detail,
    href: kind === "board" ? `/s/${r.id}` : `/u/${r.id}`,
  }));
};
export type MarkdownBlockData = {
  kind: "rich-block";
  v: 1;
  engine: "markdown";
  source: string;
  /** the plain text's font, restored when switching back to Plain */
  textFontFamily: number;
  options: MarkdownOptions;
  render: { width: number; height: number; hotspots: Hotspot[] };
};
type Block = ExcalidrawImageElement & { customData: MarkdownBlockData };

export const isMarkdownBlock = (e: ExcalidrawElement | undefined | null): e is Block =>
  !!e &&
  !e.isDeleted &&
  e.type === "image" &&
  (e.customData as Partial<MarkdownBlockData> | undefined)?.kind === "rich-block" &&
  (e.customData as Partial<MarkdownBlockData>).engine === "markdown";

const isFreeText = (e: ExcalidrawElement | undefined | null): e is ExcalidrawTextElement =>
  !!e && !e.isDeleted && e.type === "text" && !e.containerId;

const MIN_WIDTH = 240;
const MAX_START_WIDTH = 720;

/** scene point → is it inside element `e` (rotation included)? */
function hit(e: ExcalidrawElement, x: number, y: number) {
  const cx = e.x + e.width / 2;
  const cy = e.y + e.height / 2;
  const cos = Math.cos(-e.angle);
  const sin = Math.sin(-e.angle);
  const lx = cx + (x - cx) * cos - (y - cy) * sin;
  const ly = cy + (x - cx) * sin + (y - cy) * cos;
  return lx >= e.x && lx <= e.x + e.width && ly >= e.y && ly <= e.y + e.height;
}

type Bar = { id: string; kind: "text" | "markdown"; left: number; top: number; suggest: boolean };
/** `at` set = a new block, created at that scene point when the editor is closed */
type Editing = {
  id: string;
  source: string;
  left: number;
  top: number;
  width: number;
  at?: { x: number; y: number };
  /** text to select when the editor opens (a template's placeholder) */
  select?: [number, number];
};
const NEW_BLOCK = "new-markdown-block";
/** a paste that looks like Markdown, waiting for "as Markdown" or "as plain text" */
type PasteOffer = {
  markdown: string | null; // null while HTML is being converted
  text: string;
  html: string;
  at: { x: number; y: number };
  /** the cursor (viewport) when it was pasted: Excalidraw pastes where its cursor is */
  pointer: { x: number; y: number };
  left: number;
  top: number;
};
/** the first ```mermaid fence of a Markdown source, or null */
const firstMermaid = (source: string) =>
  source.match(/^[ \t]*(`{3,}|~{3,})[ \t]*mermaid\b[^\n]*\n([\s\S]*?)^[ \t]*\1[ \t]*$/m)?.[2] ??
  null;

/** files that become blocks when dropped on the board */
const MAX_DROP = 100_000;
const dropKind = (name: string) => {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "mmd" || ext === "mermaid") return "mermaid";
  if (ext === "puml" || ext === "plantuml") return "plantuml";
  if (ext === "md" || ext === "markdown") return "markdown";
  return null;
};

/** pastes we hand back to Excalidraw untouched (plain text) */
const handedBack = new WeakSet<Event>();
const STRUCTURED_HTML = /<(table|pre|h[1-6]|ul|ol|blockquote)[\s>]/i;
/** what "PlantUML diagram" in the Generate menu starts with; the message line gets selected */
const PLANTUML_START = "```plantuml\n@startuml\nAlice -> Bob: Hello\n@enduml\n```";
const PLANTUML_SELECT: [number, number] = [
  PLANTUML_START.indexOf("Alice"),
  PLANTUML_START.indexOf("\n@enduml"),
];
const TOOL = { type: "custom", customType: "markdown" } as const;
const NEW_BLOCK_WIDTH = 360;

export function MarkdownBlocks({
  api,
  mod,
  sceneId,
}: {
  api: ExcalidrawImperativeAPI;
  mod: ExcalidrawModule;
  /** where pasted images are stored */
  sceneId: string;
}) {
  const [bar, setBar] = useState<Bar | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const editingRef = useRef<Editing | null>(null);
  editingRef.current = editing;
  const renderSeq = useRef(new Map<string, number>());
  const [toolOn, setToolOn] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [offer, setOffer] = useState<PasteOffer | null>(null);

  const el = useCallback((id: string) => api.getSceneElements().find((e) => e.id === id), [api]);
  const toScreen = useCallback(
    (x: number, y: number) => {
      const s = api.getAppState();
      return { left: (x + s.scrollX) * s.zoom.value, top: (y + s.scrollY) * s.zoom.value };
    },
    [api],
  );

  /** render `source` and put the result on the board: a new block for a text, or an updated one */
  const place = useCallback(
    async (
      target: ExcalidrawTextElement | Block,
      source: string,
      options: MarkdownOptions,
      textFontFamily: number,
      opts?: { capture?: boolean; onlyIfUnchanged?: boolean },
    ) => {
      const seq = (renderSeq.current.get(target.id) ?? 0) + 1;
      renderSeq.current.set(target.id, seq);
      const rendered = await renderMarkdown(source, options);
      if (renderSeq.current.get(target.id) !== seq) return null; // a newer render superseded this
      const r = { ...rendered, svg: stampBlockSvg(rendered.svg) };
      const fileId = (await svgFileId(r.svg)) as FileId;
      if (!api.getFiles()[fileId]) {
        const asset = await resolveBlockDisplayAsset(
          fileId,
          svgDataUrl(r.svg),
          r.svg.length,
          r.width,
          r.height,
        );
        if (renderSeq.current.get(target.id) !== seq) return null; // superseded while rasterizing
        api.addFiles([
          {
            id: fileId,
            mimeType: asset.mimeType,
            dataURL: asset.dataURL,
            created: Date.now(),
          } as BinaryFileData,
        ]);
      }
      const customData: MarkdownBlockData = {
        kind: "rich-block",
        v: 1,
        engine: "markdown",
        source,
        textFontFamily,
        options,
        render: { width: r.width, height: r.height, hotspots: r.hotspots },
      };
      const current = api.getSceneElementsIncludingDeleted();
      if (isMarkdownBlock(target)) {
        const live = current.find((e) => e.id === target.id);
        if (!live || live.isDeleted) return null;
        if (opts?.onlyIfUnchanged) {
          // the block changed while it rendered (e.g. the AI rewrote it): never write the old
          // source over the new one; the caller queues the new version instead
          const now = live.customData as Partial<MarkdownBlockData> | undefined;
          if (
            now?.source !== source ||
            JSON.stringify(now?.options ?? null) !== JSON.stringify(options ?? null)
          )
            return null;
        }
        const updated = mod.newElementWith(
          live as Block,
          {
            fileId,
            status: "saved", // a block added by the MCP server waits as "pending" (ADR 0034)
            width: r.width,
            height: r.height,
            scale: [1, 1],
            customData,
          } as never,
        );
        api.updateScene({
          elements: current.map((e) => (e.id === target.id ? updated : e)),
          captureUpdate:
            opts?.capture === false
              ? mod.CaptureUpdateAction.NEVER
              : mod.CaptureUpdateAction.IMMEDIATELY,
        });
        return updated;
      }
      const [img] = mod.convertToExcalidrawElements([
        {
          type: "image",
          x: target.x,
          y: target.y,
          width: r.width,
          height: r.height,
          fileId,
          status: "saved",
          angle: target.angle,
          customData,
        },
      ]);
      if (!img) return null;
      const block = mod.newElementWith(img, {
        groupIds: target.groupIds,
        frameId: target.frameId,
        locked: target.locked,
      } as never);
      api.updateScene({
        elements: [
          ...current.map((e) =>
            e.id === target.id ? mod.newElementWith(e, { isDeleted: true }) : e,
          ),
          block,
        ],
        appState: { selectedElementIds: { [block.id]: true } },
        captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
      });
      return block;
    },
    [api, mod],
  );

  // blocks written by the MCP server come without a picture (customData.pending): the first
  // editor who has the board open renders them through a bounded queue (max 2 at once) with a
  // realtime claim so multiple tabs don't duplicate work or freeze the UI (ADR 0034)
  useEffect(() => {
    const MAX_CONCURRENT = 2;
    const inFlight = new Set<string>();
    const pendingQueue: Block[] = [];
    const failed = new Set<string>();
    let running = 0;
    let queued = false;
    let disposed = false;

    const pump = () => {
      if (disposed) return;
      while (running < MAX_CONCURRENT && pendingQueue.length > 0) {
        const b = pendingQueue.shift() as Block;
        const key = `${b.id}:${b.version}`;
        if (inFlight.has(b.id) || failed.has(key)) continue;
        inFlight.add(b.id);
        running++;
        void (async () => {
          const claimed = await claimPendingRender(b.id);
          if (!claimed || disposed) return;
          const cd = b.customData as MarkdownBlockData & { pending?: boolean };
          try {
            await place(b, cd.source, cd.options, cd.textFontFamily, {
              capture: false,
              onlyIfUnchanged: true,
            });
          } catch {
            failed.add(key);
          } finally {
            releasePendingRender(b.id);
          }
        })().finally(() => {
          inFlight.delete(b.id);
          running--;
          // a newer version that arrived while this one rendered was skipped by check():
          // look again, so it gets its own render
          scheduleCheck();
          pump();
        });
      }
    };

    const check = () => {
      queued = false;
      const files = api.getFiles();
      for (const e of api.getSceneElements()) {
        if (!isMarkdownBlock(e)) continue;
        const cd = e.customData as MarkdownBlockData & { pending?: boolean };
        // a block whose stored picture is a PNG is a blurry proxy from before plan 0004 (A1):
        // render it again from its Markdown source, once, as a sharp SVG
        const file = e.fileId ? files[e.fileId] : undefined;
        const blurry =
          !!e.fileId &&
          file?.mimeType === "image/png" &&
          !isOnScreenProxy(e.fileId) &&
          typeof cd.source === "string";
        if (
          !(cd.pending || blurry) ||
          inFlight.has(e.id) ||
          failed.has(`${e.id}:${e.version}`) ||
          pendingQueue.some((x) => x.id === e.id && x.version === e.version)
        )
          continue;
        pendingQueue.push(e);
      }
      pump();
    };
    function scheduleCheck() {
      if (queued || disposed) return;
      queued = true;
      requestAnimationFrame(check);
    }
    check();
    const unsub = api.onChange(scheduleCheck);
    return () => {
      disposed = true;
      unsub();
    };
  }, [api, place]);

  const toMarkdown = useCallback(
    async (t: ExcalidrawTextElement) => {
      const hand =
        t.fontFamily === mod.FONT_FAMILY.Excalifont || t.fontFamily === mod.FONT_FAMILY.Virgil;
      const options: MarkdownOptions = {
        // long lines would make a huge (slow) image: start at most this wide, resize if needed
        width: Math.min(MAX_START_WIDTH, Math.max(MIN_WIDTH, Math.ceil(t.width) + 16)),
        fontSize: t.fontSize,
        color: t.strokeColor === "transparent" ? "#1e1e1e" : t.strokeColor,
        look: hand ? "hand-drawn" : "clean",
        dir: "auto",
      };
      setBusy(true);
      try {
        await place(t, t.originalText || t.text, options, t.fontFamily);
      } finally {
        setBusy(false);
      }
    },
    [mod, place],
  );

  /** a block's Mermaid diagram → Excalidraw shapes, placed to its right (spec 03 §2 "convert") */
  const mermaidToShapes = useCallback(
    async (b: Block) => {
      const definition = firstMermaid(b.customData.source);
      if (definition === null) return;
      setBusy(true);
      try {
        const { parseMermaidToExcalidraw } = await import("@excalidraw/mermaid-to-excalidraw");
        const { elements } = await parseMermaidToExcalidraw(definition, {
          themeVariables: { fontSize: `${Math.round(b.customData.options.fontSize)}px` },
        });
        // types it can't turn into shapes come back as one picture: not what was asked for
        if (elements.some((e) => e.type === "image")) {
          api.setToast({
            message: "Only flowcharts, sequence and class diagrams can become shapes",
            closable: true,
            duration: 6000,
          });
          return;
        }
        const shapes = mod.convertToExcalidrawElements(elements, { regenerateIds: true });
        if (!shapes.length) return;
        const minX = Math.min(...shapes.map((e) => e.x));
        const minY = Math.min(...shapes.map((e) => e.y));
        const dx = b.x + b.width + 60 - minX;
        const dy = b.y - minY;
        const placed = shapes.map((e) => mod.newElementWith(e, { x: e.x + dx, y: e.y + dy }));
        api.updateScene({
          elements: [...api.getSceneElementsIncludingDeleted(), ...placed],
          appState: {
            selectedElementIds: Object.fromEntries(placed.map((e) => [e.id, true])),
          },
          captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
        });
        api.scrollToContent(placed, {
          fitToViewport: true,
          viewportZoomFactor: 0.8,
          animate: true,
        });
      } catch (e) {
        api.setToast({
          message: `Mermaid: ${(e as Error).message.split("\n")[0]}`,
          closable: true,
          duration: 6000,
        });
      } finally {
        setBusy(false);
      }
    },
    [api, mod],
  );

  const toPlain = useCallback(
    (b: Block) => {
      const d = b.customData;
      const [t] = mod.convertToExcalidrawElements([
        {
          type: "text",
          x: b.x,
          y: b.y,
          text: d.source,
          fontSize: d.options.fontSize,
          fontFamily: d.textFontFamily,
          strokeColor: d.options.color,
          angle: b.angle,
        },
      ]);
      if (!t) return;
      const text = mod.newElementWith(t, { groupIds: b.groupIds, frameId: b.frameId } as never);
      api.updateScene({
        elements: [
          ...api
            .getSceneElementsIncludingDeleted()
            .map((e) => (e.id === b.id ? mod.newElementWith(e, { isDeleted: true }) : e)),
          text,
        ],
        appState: { selectedElementIds: { [text.id]: true } },
        captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
      });
    },
    [api, mod],
  );

  const setOption = useCallback(
    async (b: Block, patch: Partial<MarkdownOptions>) => {
      setBusy(true);
      try {
        await place(
          b,
          b.customData.source,
          { ...b.customData.options, ...patch },
          b.customData.textFontFamily,
        );
      } finally {
        setBusy(false);
      }
    },
    [place],
  );

  const openEditor = useCallback(
    (b: Block) => {
      // someone else is editing this block (soft lock, P2.2): theirs would overwrite ours
      const who = blockLockedBy(b.id);
      if (who) {
        api.setToast({ message: `${who} is editing this block`, closable: true, duration: 4000 });
        return;
      }
      announceEditing(b.id);
      const s = api.getAppState();
      const p = toScreen(b.x, b.y);
      setBar(null);
      setEditing({
        id: b.id,
        source: b.customData.source,
        left: p.left,
        top: p.top,
        width: Math.max(360, b.width * s.zoom.value),
      });
    },
    [api, toScreen],
  );

  /** a new block from `source` with its top-left at `at` (scene coordinates) */
  const createBlock = useCallback(
    async (at: { x: number; y: number }, source: string, width = NEW_BLOCK_WIDTH) => {
      const s = api.getAppState();
      const hand =
        s.currentItemFontFamily === mod.FONT_FAMILY.Excalifont ||
        s.currentItemFontFamily === mod.FONT_FAMILY.Virgil;
      // a stand-in for the text a block normally replaces
      const spot = {
        id: NEW_BLOCK,
        x: at.x,
        y: at.y,
        angle: 0,
        groupIds: [],
        frameId: null,
        locked: false,
      } as unknown as ExcalidrawTextElement;
      setBusy(true);
      try {
        await place(
          spot,
          source,
          {
            // diagrams are wide: start wider so their labels stay readable
            width: /^\s*```\s*(mermaid|plantuml|puml)\b/m.test(source) ? MAX_START_WIDTH : width,
            fontSize: s.currentItemFontSize,
            color:
              s.currentItemStrokeColor === "transparent" ? "#1e1e1e" : s.currentItemStrokeColor,
            look: hand ? "hand-drawn" : "clean",
            dir: "auto",
          },
          s.currentItemFontFamily,
        );
      } finally {
        setBusy(false);
      }
    },
    [api, mod, place],
  );

  const closeEditor = useCallback(
    async (save: boolean) => {
      const e = editingRef.current;
      setEditing(null);
      announceEditing(null);
      if (!e || !save) return;
      if (e.at) {
        if (e.source.trim()) await createBlock(e.at, e.source);
        return;
      }
      const b = el(e.id);
      if (!isMarkdownBlock(b) || b.customData.source === e.source) return;
      if (!e.source.trim()) {
        api.updateScene({
          elements: api
            .getSceneElementsIncludingDeleted()
            .map((x) => (x.id === b.id ? mod.newElementWith(x, { isDeleted: true }) : x)),
          captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
        });
        return;
      }
      await place(b, e.source, b.customData.options, b.customData.textFontFamily);
    },
    [api, el, mod, place, createBlock],
  );

  // Paste: text (or HTML from GitHub/Notion/Docs) that looks like Markdown is held back and two
  // choices are offered at the pointer (spec 01 §2). Excalidraw would make one text per line.
  useEffect(() => {
    let pointer = { x: 0, y: 0 };
    const onMove = (e: PointerEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
    };
    const onPaste = (e: ClipboardEvent) => {
      if (handedBack.has(e) || editingRef.current) return;
      if ((e.target as HTMLElement | null)?.closest?.("input,textarea,[contenteditable]")) return;
      const s = api.getAppState();
      if (s.viewModeEnabled || s.editingTextElement) return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      const html = e.clipboardData?.getData("text/html") ?? "";
      if (!text.trim() || /^\s*\{\s*"type"\s*:\s*"excalidraw/.test(text)) return;
      if (!looksLikeMarkdown(text) && !STRUCTURED_HTML.test(html)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const at = {
        x: (pointer.x - s.offsetLeft) / s.zoom.value - s.scrollX,
        y: (pointer.y - s.offsetTop) / s.zoom.value - s.scrollY,
      };
      const p = toScreen(at.x, at.y);
      setOffer({ markdown: null, text, html, at, pointer, left: p.left, top: p.top });
      void pasteOffer(text, html).then((markdown) =>
        setOffer((o) => (o && o.text === text ? { ...o, markdown: markdown ?? text } : o)),
      );
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("paste", onPaste, true);
    return () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("paste", onPaste, true);
    };
  }, [api, toScreen]);

  // Dropping a diagram or Markdown file on the board makes a block from it (spec 03 §4)
  useEffect(() => {
    const onDrop = (e: DragEvent) => {
      const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => dropKind(f.name));
      if (!files.length || !(e.target as HTMLElement | null)?.closest?.(".excalidraw")) return;
      const s = api.getAppState();
      if (s.viewModeEnabled) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const base = {
        x: (e.clientX - s.offsetLeft) / s.zoom.value - s.scrollX,
        y: (e.clientY - s.offsetTop) / s.zoom.value - s.scrollY,
      };
      void (async () => {
        let y = base.y;
        for (const f of files) {
          if (f.size > MAX_DROP) {
            api.setToast({ message: `${f.name} is too big (100 KB at most)`, closable: true });
            continue;
          }
          const text = (await f.text()).replace(/\r\n?/g, "\n").trim();
          const kind = dropKind(f.name);
          if (!text || !kind) continue;
          const source = kind === "markdown" ? text : `\`\`\`${kind}\n${text}\n\`\`\``;
          await createBlock({ x: base.x, y }, source, MAX_START_WIDTH);
          y += 40; // several files: a small step down, each its own block
        }
      })();
    };
    window.addEventListener("drop", onDrop, true);
    return () => window.removeEventListener("drop", onDrop, true);
  }, [api, createBlock]);

  const pasteAsMarkdown = async (o: PasteOffer) => {
    setOffer(null);
    // pasted documents are often wide (tables): start wider than a typed block
    await createBlock(o.at, o.markdown ?? o.text, MAX_START_WIDTH);
  };
  const pasteAsText = (o: PasteOffer) => {
    // Excalidraw pastes it as if we never looked. It only takes a paste when the canvas is under
    // its cursor, which is now on our bar: remove the bar, then put its cursor back where it was.
    flushSync(() => setOffer(null));
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: o.pointer.x,
        clientY: o.pointer.y,
        bubbles: true,
      }),
    );
    // ...and it only takes it while the focus is inside it (our button had the focus)
    document
      .querySelector<HTMLElement>(".excalidraw-container, .excalidraw")
      ?.focus({ preventScroll: true });
    const data = new DataTransfer();
    data.setData("text/plain", o.text);
    const ev = new ClipboardEvent("paste", {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    });
    handedBack.add(ev);
    document.dispatchEvent(ev);
  };

  // "PlantUML diagram" in the Generate group of Excalidraw's extra-tools menu, right after
  // "Mermaid to Excalidraw": a copy of that item (same look), opening our editor with a template.
  // Excalidraw has no slot for it (its TTDDialogTrigger is the AI dialog), so it goes in by DOM.
  useEffect(() => {
    const host = document.querySelector(".excalidraw") ?? document.body;
    const mount = () => {
      const mermaid = Array.from(
        host.querySelectorAll<HTMLElement>(".dropdown-menu .dropdown-menu-item"),
      ).find((b) => /Mermaid/.test(b.textContent ?? ""));
      if (!mermaid || mermaid.nextElementSibling?.matches("[data-testid=toolbar-plantuml]")) return;
      const item = mermaid.cloneNode(true) as HTMLElement;
      item.dataset.testid = "toolbar-plantuml";
      item.removeAttribute("aria-selected");
      item.title = "Write a PlantUML diagram (drawn on this server)";
      const text = item.querySelector(".dropdown-menu-item__text");
      if (text) text.textContent = "PlantUML diagram";
      const icon = item.querySelector(".dropdown-menu-item__icon");
      if (icon)
        icon.innerHTML =
          '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="5" rx="1"/><rect x="14" y="16" width="7" height="5" rx="1"/><path d="M6.5 8v5.5h11V16"/></svg>';
      item.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        // close the menu the way its own button does
        document.querySelector<HTMLElement>(".App-toolbar__extra-tools-trigger")?.click();
        const st = api.getAppState();
        if (st.viewModeEnabled) return;
        const width = Math.max(360, NEW_BLOCK_WIDTH * st.zoom.value);
        const at = {
          x: (st.width / 2 - width / 2) / st.zoom.value - st.scrollX,
          y: st.height / 3 / st.zoom.value - st.scrollY,
        };
        const p = toScreen(at.x, at.y);
        setBar(null);
        setEditing({
          id: NEW_BLOCK,
          source: PLANTUML_START,
          left: p.left,
          top: p.top,
          width,
          at,
          select: PLANTUML_SELECT,
        });
      });
      mermaid.after(item);
    };
    const observer = new MutationObserver(mount);
    observer.observe(host, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [api, toScreen]);

  // the format bar follows the selection; resized blocks re-flow when the drag ends
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const s = api.getAppState();
      setToolOn(s.activeTool.type === "custom" && s.activeTool.customType === TOOL.customType);
      mountToolButton();
      const ids = Object.keys(s.selectedElementIds).filter((id) => s.selectedElementIds[id]);
      const one = ids.length === 1 ? el(ids[0] as string) : undefined;
      // a selected block is text to the user: no crop button, our own hint (see globals.css)
      if (isMarkdownBlock(one)) document.body.dataset.mdBlockSelected = "true";
      else delete document.body.dataset.mdBlockSelected;
      if (
        !one ||
        s.editingTextElement ||
        s.viewModeEnabled ||
        editingRef.current ||
        (!isFreeText(one) && !isMarkdownBlock(one))
      ) {
        setBar(null);
        return;
      }
      const p = toScreen(one.x, one.y);
      setBar({
        id: one.id,
        kind: isMarkdownBlock(one) ? "markdown" : "text",
        left: Math.max(8, p.left),
        top: Math.max(8, p.top - 44),
        suggest: isFreeText(one) && looksLikeMarkdown(one.originalText || one.text),
      });
    };
    // the Markdown tool's button lives in Excalidraw's toolbar, right after Text
    // (re-attached if the toolbar re-renders, e.g. on a layout change)
    let mine: HTMLElement | null = null;
    const mountToolButton = () => {
      const text = document.querySelector('[data-testid="toolbar-text"]')?.closest("label");
      if (!text) return;
      if (mine && text.nextElementSibling === mine) return;
      mine ??= document.createElement("span");
      mine.dataset.sabboraTool = "markdown";
      mine.style.display = "contents";
      text.after(mine);
      setSlot(mine);
    };
    const unsubscribe = api.onChange(() => {
      if (!frame) frame = requestAnimationFrame(update);
    });
    update();

    const reflow = () =>
      setTimeout(() => {
        for (const b of api.getSceneElements()) {
          if (!isMarkdownBlock(b)) continue;
          const o = b.customData.options;
          const widthChanged = Math.abs(b.width - o.width) > 1;
          const heightChanged = Math.abs(b.height - b.customData.render.height) > 1;
          if (!widthChanged && !heightChanged) continue;
          void place(
            b,
            b.customData.source,
            {
              ...o,
              width: Math.max(80, Math.round(b.width)),
              // dragging the height fixes it; dragging only the width keeps it as it was
              height: heightChanged ? Math.max(24, Math.round(b.height)) : o.height,
            },
            b.customData.textFontFamily,
          );
        }
      }, 0);

    // Excalidraw keeps an image's aspect ratio unless Shift is held; a Markdown block is text,
    // so flip that while one is being resized: sides → width only, Shift → keep the ratio
    const flipShift = (e: PointerEvent) => {
      const s = api.getAppState();
      if (!s.isResizing) return;
      const ids = Object.keys(s.selectedElementIds).filter((id) => s.selectedElementIds[id]);
      if (!ids.length || !ids.every((id) => isMarkdownBlock(el(id)))) return;
      const shift = e.shiftKey;
      Object.defineProperty(e, "shiftKey", { get: () => !shift });
    };

    const toScene = (e: MouseEvent) => {
      const s = api.getAppState();
      return {
        x: (e.clientX - s.offsetLeft) / s.zoom.value - s.scrollX,
        y: (e.clientY - s.offsetTop) / s.zoom.value - s.scrollY,
      };
    };
    const blockAt = (e: MouseEvent) => {
      const p = toScene(e);
      const all = api.getSceneElements();
      for (let i = all.length - 1; i >= 0; i--) {
        const b = all[i];
        if (isMarkdownBlock(b) && hit(b, p.x, p.y)) return { b, p };
      }
      return null;
    };
    const onCanvas = (e: Event) => (e.target as HTMLElement | null)?.tagName === "CANVAS";

    // double-click a block: edit its source (instead of Excalidraw's image crop)
    const onDblClick = (e: MouseEvent) => {
      if (!onCanvas(e) || api.getAppState().viewModeEnabled) return;
      const found = blockAt(e);
      if (!found) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      openEditor(found.b);
    };
    // Ctrl/Cmd+click a link inside a block; a checkbox toggles (see below); with the Markdown
    // tool, a click starts a new block
    const onPointerDown = (e: PointerEvent) => {
      const s = api.getAppState();
      if (
        onCanvas(e) &&
        s.activeTool.type === "custom" &&
        s.activeTool.customType === TOOL.customType
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (s.viewModeEnabled) return;
        const at = toScene(e);
        api.setActiveTool({ type: "selection" });
        api.updateScene({
          appState: { selectedElementIds: {} },
          captureUpdate: mod.CaptureUpdateAction.NEVER,
        });
        const p = toScreen(at.x, at.y);
        setBar(null);
        setEditing({
          id: NEW_BLOCK,
          source: "",
          left: p.left,
          top: p.top,
          width: Math.max(360, NEW_BLOCK_WIDTH * s.zoom.value),
          at,
        });
        return;
      }
      if (!onCanvas(e) || s.viewModeEnabled) return;
      const mod_ = e.ctrlKey || e.metaKey;
      const found = blockAt(e);
      if (!found) return;
      const { b, p } = found;
      const scale = b.customData.render.width / b.width;
      const lx = (p.x - b.x) * scale;
      const ly = (p.y - b.y) * scale;
      const spot = b.customData.render.hotspots.find(
        (h) =>
          lx >= h.rect.x &&
          lx <= h.rect.x + h.rect.w &&
          ly >= h.rect.y &&
          ly <= h.rect.y + h.rect.h,
      );
      if (!spot) return;
      if (spot.type === "task") {
        // a checkbox: Ctrl/Cmd+click, or a plain click once the block is the selection
        const ids = Object.keys(s.selectedElementIds).filter((id) => s.selectedElementIds[id]);
        if (!mod_ && !(ids.length === 1 && ids[0] === b.id)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const next = toggleTask(b.customData.source, spot.index);
        if (next !== null) void place(b, next, b.customData.options, b.customData.textFontFamily);
        return;
      }
      if (!mod_) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const target = elementIdFromHref(spot.href);
      const board = target ? null : parseBoardLink(spot.href, location.origin);
      const here = location.pathname.match(/^\/s\/([^/?#]+)/)?.[1];
      if (target) goToElement(api, target);
      else if (board && board.sceneId === here && board.elementId)
        goToElement(api, board.elementId);
      else if (board) location.assign(boardLink("", board.sceneId, board.elementId ?? undefined));
      else window.open(spot.href, "_blank", "noopener,noreferrer");
    };
    // Enter on a selected block: edit it
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || editingRef.current) return;
      if ((e.target as HTMLElement | null)?.closest("input,textarea,[contenteditable]")) return;
      const s = api.getAppState();
      if (s.editingTextElement || s.viewModeEnabled) return;
      const ids = Object.keys(s.selectedElementIds).filter((id) => s.selectedElementIds[id]);
      const one = ids.length === 1 ? el(ids[0] as string) : undefined;
      if (!isMarkdownBlock(one)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      openEditor(one);
    };

    window.addEventListener("pointerup", reflow, true);
    window.addEventListener("pointermove", flipShift, true);
    window.addEventListener("dblclick", onDblClick, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      unsubscribe();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("pointerup", reflow, true);
      window.removeEventListener("pointermove", flipShift, true);
      window.removeEventListener("dblclick", onDblClick, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      mine?.remove();
      setSlot(null);
      delete document.body.dataset.mdBlockSelected;
    };
  }, [api, mod, el, place, openEditor, toScreen]);

  const current = bar ? el(bar.id) : undefined;
  const seg = (active: boolean) =>
    `rounded px-2 py-0.5 ${active ? "bg-[#6965db] text-white" : "text-stone-700 hover:bg-stone-100"}`;

  return (
    <>
      {slot &&
        createPortal(
          <label
            className="ToolIcon Shape ToolIcon_size_medium"
            title="Markdown — click the board to write Markdown"
          >
            <input
              type="radio"
              name="sabbora-markdown-tool"
              aria-label="Markdown"
              data-testid="toolbar-markdown"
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
                <title>Markdown</title>
                <rect x="2.5" y="5.5" width="19" height="13" rx="2" />
                <path d="M6 15V9l2.5 3L11 9v6M16.5 9v6m0 0-2-2m2 2 2-2" />
              </svg>
            </div>
          </label>,
          slot,
        )}
      {bar && current && (
        <div
          role="toolbar"
          aria-label="Text format"
          data-testid="text-format"
          className="absolute z-20 flex items-center gap-1 rounded-lg border border-stone-200 bg-surface p-1 text-xs shadow-md"
          style={{ left: bar.left, top: bar.top }}
        >
          <button
            type="button"
            className={seg(bar.kind === "text")}
            aria-pressed={bar.kind === "text"}
            disabled={busy}
            onClick={() => isMarkdownBlock(current) && toPlain(current)}
          >
            Plain
          </button>
          <button
            type="button"
            className={`${seg(bar.kind === "markdown")} ${bar.suggest ? "ring-2 ring-[#6965db]/50" : ""}`}
            aria-pressed={bar.kind === "markdown"}
            disabled={busy}
            title={bar.suggest ? "This looks like Markdown" : undefined}
            onClick={() => isFreeText(current) && void toMarkdown(current)}
          >
            Markdown
          </button>
          {bar.suggest && <span className="px-1 text-[#6965db]">Looks like Markdown</span>}
          {isMarkdownBlock(current) && (
            <>
              <span className="mx-1 h-4 w-px bg-stone-200" />
              {(["auto", "rtl", "ltr"] as TextDirection[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={seg(current.customData.options.dir === d)}
                  aria-pressed={current.customData.options.dir === d}
                  aria-label={`Direction: ${d}`}
                  disabled={busy}
                  onClick={() => void setOption(current, { dir: d })}
                >
                  {d === "auto" ? "Auto" : d.toUpperCase()}
                </button>
              ))}
              <span className="mx-1 h-4 w-px bg-stone-200" />
              {(["hand-drawn", "clean"] as Look[]).map((l) => (
                <button
                  key={l}
                  type="button"
                  className={seg(current.customData.options.look === l)}
                  aria-pressed={current.customData.options.look === l}
                  disabled={busy}
                  onClick={() => void setOption(current, { look: l })}
                >
                  {l === "hand-drawn" ? "Hand" : "Clean"}
                </button>
              ))}
              {current.customData.options.height !== undefined && (
                <>
                  <span className="mx-1 h-4 w-px bg-stone-200" />
                  <button
                    type="button"
                    className={seg(false)}
                    disabled={busy}
                    title="Let the height follow the content again"
                    onClick={() => {
                      const { height: _fixed, ...auto } = current.customData.options;
                      void place(
                        current,
                        current.customData.source,
                        auto,
                        current.customData.textFontFamily,
                      );
                    }}
                  >
                    Fit height
                  </button>
                </>
              )}
              {firstMermaid(current.customData.source) !== null && (
                <>
                  <span className="mx-1 h-4 w-px bg-stone-200" />
                  <button
                    type="button"
                    className={seg(false)}
                    disabled={busy}
                    title="Copy the Mermaid diagram next to the block as shapes you can edit"
                    onClick={() => void mermaidToShapes(current)}
                  >
                    To shapes
                  </button>
                </>
              )}
              <span className="mx-1 h-4 w-px bg-stone-200" />
              <button type="button" className={seg(false)} onClick={() => openEditor(current)}>
                Edit
              </button>
            </>
          )}
        </div>
      )}
      {offer && (
        <div
          role="dialog"
          aria-label="Paste"
          data-testid="paste-offer"
          className="absolute z-30 flex items-center gap-1 rounded-lg border border-stone-200 bg-surface p-1 text-xs shadow-lg"
          style={{ left: Math.max(8, offer.left), top: Math.max(8, offer.top) }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") setOffer(null);
          }}
        >
          <span className="px-1 text-stone-500">Looks like Markdown</span>
          <button
            type="button"
            // biome-ignore lint/a11y/noAutofocus: the choice the user has to make now
            autoFocus
            disabled={offer.markdown === null}
            className="rounded bg-[#6965db] px-2 py-1 text-white disabled:opacity-60"
            onClick={() => void pasteAsMarkdown(offer)}
          >
            Paste as Markdown
          </button>
          <button
            type="button"
            className="rounded px-2 py-1 text-stone-700 hover:bg-stone-100"
            onClick={() => pasteAsText(offer)}
          >
            Paste as plain text
          </button>
          <button
            type="button"
            aria-label="Cancel paste"
            className="rounded px-1.5 py-1 text-stone-400 hover:bg-stone-100"
            onClick={() => setOffer(null)}
          >
            ×
          </button>
        </div>
      )}
      {editing && (
        <div
          className="absolute z-30 flex flex-col overflow-hidden rounded-lg border border-[#6965db] bg-surface shadow-lg"
          style={{
            left: Math.max(8, editing.left),
            top: Math.max(8, editing.top),
            width: editing.width,
          }}
        >
          <MarkdownEditor
            key={`${editing.id}:${editing.at?.x ?? ""}:${editing.at?.y ?? ""}`}
            value={editing.source}
            select={editing.select}
            onChange={(source) => {
              const e = editingRef.current;
              if (e) setEditing({ ...e, source });
            }}
            onDone={() => void closeEditor(true)}
            onBlur={() => void closeEditor(true)}
            complete={completeLinks}
            uploadImage={(file) => uploadBoardImage(sceneId, file)}
          />
          <div className="border-t border-stone-100 bg-stone-50 px-3 py-1 text-[11px] text-stone-500">
            Markdown (GFM) · paste or drop images · Esc or Ctrl+Enter to finish · Ctrl+Z undoes
          </div>
        </div>
      )}
    </>
  );
}

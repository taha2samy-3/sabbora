"use client";
// A search box on top of Excalidraw's Library tab (plan 0001). Excalidraw 0.18 has none, so we put
// ours inside its panel: typing hides the normal list and shows the matching items. Click one to put
// it in the middle of the view, or drag it onto the board (Excalidraw's own library drop format).
// It searches item names, the text inside items and the name of the library they came from.
import type { ExcalidrawImperativeAPI, LibraryItems } from "@excalidraw/excalidraw/types";
import { Search, X } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  cloneItemForBoard,
  freeSpot,
  itemBox,
  type LibraryItem,
  searchItems,
} from "../../../lib/library-core.ts";

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");
const LIB_MIME = "application/vnd.excalidrawlib+json";
const MAX_SHOWN = 120;
/** an inserted item is at most this big (scene px) on its longest side */
const FIT_SIZE = 320;

type Props = {
  api: ExcalidrawImperativeAPI;
  mod: ExcalidrawModule;
  items: LibraryItems;
  sources: Record<string, string>;
  /** the Library tab is showing */
  open: boolean;
  canEdit: boolean;
};

/** finds Excalidraw's library panel and keeps a slot for us at its top (it re-renders on load) */
function useLibrarySlot(open: boolean) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) {
      setSlot(null);
      return;
    }
    const attach = () => {
      const panel = document.querySelector<HTMLElement>(".default-sidebar .layer-ui__library");
      if (!panel) return;
      let el = panel.querySelector<HTMLElement>(":scope > .sab-library-search");
      if (!el) {
        el = document.createElement("div");
        el.className = "sab-library-search";
        panel.prepend(el);
      }
      setSlot((s) => (s === el ? s : el));
    };
    attach();
    const root = document.querySelector(".excalidraw") ?? document.body;
    const mo = new MutationObserver(attach);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [open]);
  return slot;
}

export function LibrarySearch({ api, mod, items, sources, open, canEdit }: Props) {
  const slot = useLibrarySlot(open);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const sourceOf = useMemo(() => new Map(Object.entries(sources)), [sources]);
  const q = query.trim();
  const matches = useMemo(
    () => (q ? searchItems(items as unknown as LibraryItem[], q, sourceOf) : []),
    [items, q, sourceOf],
  );

  // the normal list hides while a search is on
  useEffect(() => {
    const panel = slot?.parentElement;
    if (!panel) return;
    if (q) panel.setAttribute("data-searching", "");
    else panel.removeAttribute("data-searching");
    return () => panel.removeAttribute("data-searching");
  }, [slot, q]);

  if (!slot) return null;

  const insert = (item: LibraryItem) => {
    if (!canEdit) return;
    const st = api.getAppState();
    const z = st.zoom.value;
    const box = itemBox(item);
    // huge library items (some are drawn 1000px wide) come in at a sensible size
    const scale = Math.min(1, FIT_SIZE / Math.max(box.width, box.height, 1));
    const w = box.width * scale;
    const h = box.height * scale;
    const cx = -st.scrollX + st.width / 2 / z;
    const cy = -st.scrollY + st.height / 2 / z;
    const spot = freeSpot(api.getSceneElements(), cx - w / 2, cy - h / 2, w, h);
    const added = cloneItemForBoard(item, spot.x, spot.y, scale);
    // restore gives the new elements valid fractional indices after the existing ones
    const next = mod.restoreElements(
      [...api.getSceneElementsIncludingDeleted(), ...added] as never,
      null,
    );
    api.updateScene({
      elements: next,
      appState: {
        selectedElementIds: Object.fromEntries(added.map((e) => [e.id, true])),
      } as never,
      captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
    });
  };

  return createPortal(
    <div className="flex flex-col gap-2 px-3 pt-1 pb-2" data-testid="library-search">
      <div className="sab-search-field">
        <Search className="h-4 w-4 shrink-0 opacity-60" aria-hidden />
        <input
          ref={input}
          type="search"
          dir="auto"
          value={query}
          placeholder="Search library"
          aria-label="Search library"
          data-testid="library-search-input"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // keep Excalidraw's shortcuts away from what we type
            e.stopPropagation();
            if (e.key === "Escape") {
              if (query) setQuery("");
              else input.current?.blur();
            }
          }}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              input.current?.focus();
            }}
            className="sab-icon-button"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        )}
      </div>
      {q && (
        <section aria-label="Library matches" className="flex flex-col gap-2">
          <h3 className="sab-section-title">
            Library matches <span className="opacity-60">{matches.length}</span>
          </h3>
          {matches.length === 0 ? (
            <p className="sab-empty" data-testid="library-search-empty">
              No items match “{q}”. Try another word, or browse libraries below to add more.
            </p>
          ) : (
            <ul className="grid grid-cols-3 gap-2" data-testid="library-search-results">
              {matches.slice(0, MAX_SHOWN).map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    draggable={canEdit}
                    disabled={!canEdit}
                    title={`${item.name || "Unnamed item"}${sourceOf.get(item.id) ? ` · ${sourceOf.get(item.id)}` : ""}${canEdit ? "\nClick to add, or drag onto the board" : ""}`}
                    onClick={() => insert(item)}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(
                        LIB_MIME,
                        JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: [item] }),
                      );
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    className="sab-library-tile"
                  >
                    <Preview mod={mod} item={item} />
                    <span className="sab-tile-name">{item.name || "Unnamed"}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {matches.length > MAX_SHOWN && (
            <p className="sab-empty">
              Showing {MAX_SHOWN} of {matches.length}. Add a word to narrow it down.
            </p>
          )}
        </section>
      )}
    </div>,
    slot,
  );
}

const previews = new Map<string, string>();

/** the item drawn as SVG, cached by id and element versions */
const Preview = memo(function Preview({ mod, item }: { mod: ExcalidrawModule; item: LibraryItem }) {
  const key = `${item.id}:${item.elements.map((e) => e.version ?? 0).join(".")}`;
  const [svg, setSvg] = useState(() => previews.get(key) ?? "");
  useEffect(() => {
    if (previews.has(key)) return setSvg(previews.get(key) as string);
    let gone = false;
    mod
      .exportToSvg({
        elements: item.elements as never,
        appState: { exportBackground: false },
        files: null,
        exportPadding: 6,
        skipInliningFonts: true,
      })
      .then((el: SVGSVGElement) => {
        el.removeAttribute("width");
        el.removeAttribute("height");
        const html = el.outerHTML;
        previews.set(key, html);
        if (!gone) setSvg(html);
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [mod, item, key]);
  return (
    <span
      className="sab-tile-preview"
      aria-hidden
      // our own export of sanitized library elements (scripts and links removed on the server)
      // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG produced by Excalidraw's exporter
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
});

"use client";
// Layers Panel inside Excalidraw's unified sidebar (Phase 4B): visibility, lock, jump & z-order.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { ArrowDown, ArrowUp, Eye, EyeOff, Lock, Unlock } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { cx, inputClass } from "../../ui.tsx";

type LayerEl = {
  id: string;
  type: string;
  name?: string | null;
  text?: string;
  opacity?: number;
  locked?: boolean;
  isDeleted?: boolean;
};

function labelOf(el: LayerEl): string {
  if (el.name?.trim()) return el.name.trim();
  if (el.text?.trim()) return el.text.trim().slice(0, 32);
  return `${el.type} (${el.id.slice(0, 6)})`;
}

export function LayersPanel({
  api,
  canEdit,
  open,
  host,
}: {
  api: ExcalidrawImperativeAPI;
  canEdit: boolean;
  open: boolean;
  host: HTMLElement | null;
}) {
  const [elements, setElements] = useState<LayerEl[]>([]);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    if (!open) return;
    const sync = () => {
      const live = (api.getSceneElements() as readonly LayerEl[]).filter((e) => !e.isDeleted);
      setElements([...live].reverse()); // top-most layer first
    };
    sync();
    const id = window.setInterval(sync, 700);
    return () => window.clearInterval(id);
  }, [api, open]);

  if (!host) return null;

  const updateEl = (id: string, patch: Partial<LayerEl>) => {
    const all = api.getSceneElements() as readonly Record<string, unknown>[];
    const next = all.map((el) =>
      el.id === id ? { ...el, ...patch, version: Number(el.version ?? 0) + 1 } : el,
    );
    api.updateScene({ elements: next as never });
  };

  const shiftZ = (id: string, dir: 1 | -1) => {
    const all = [...(api.getSceneElements() as readonly LayerEl[])];
    const idx = all.findIndex((e) => e.id === id);
    const target = idx + dir;
    if (idx === -1 || target < 0 || target >= all.length) return;
    const [item] = all.splice(idx, 1);
    if (!item) return;
    all.splice(target, 0, item);
    api.updateScene({ elements: all as never });
  };

  const q = filter.trim().toLowerCase();
  const visible = q ? elements.filter((e) => labelOf(e).toLowerCase().includes(q)) : elements;

  return createPortal(
    <div data-testid="layers-panel" className="flex h-full flex-col gap-2 p-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-stone-900">Layers ({elements.length})</span>
      </div>
      <input
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filter layers…"
        aria-label="Filter layers"
        className={cx(inputClass, "h-8 text-xs")}
      />
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
        {visible.length === 0 ? (
          <li className="py-6 text-center text-stone-500">No layers found.</li>
        ) : (
          visible.map((el) => {
            const hidden = (el.opacity ?? 100) === 0;
            return (
              <li
                key={el.id}
                className="flex items-center gap-1 rounded-lg border border-stone-200 bg-surface px-2 py-1.5 hover:border-brand/40"
              >
                <button
                  type="button"
                  onClick={() => {
                    api.scrollToContent([el as never], { fitToContent: true, animate: true });
                    api.updateScene({ appState: { selectedElementIds: { [el.id]: true } } });
                  }}
                  dir="auto"
                  className={cx(
                    "min-w-0 flex-1 cursor-pointer truncate text-start",
                    hidden && "line-through opacity-50",
                  )}
                >
                  {labelOf(el)}
                </button>
                {canEdit && (
                  <>
                    <button
                      type="button"
                      aria-label="Move layer up"
                      onClick={() => shiftZ(el.id, 1)}
                      className="cursor-pointer rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-800"
                    >
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label="Move layer down"
                      onClick={() => shiftZ(el.id, -1)}
                      className="cursor-pointer rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-800"
                    >
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label={hidden ? "Show layer" : "Hide layer"}
                      onClick={() => updateEl(el.id, { opacity: hidden ? 100 : 0 })}
                      className="cursor-pointer rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-800"
                    >
                      {hidden ? (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden />
                      ) : (
                        <Eye className="h-3.5 w-3.5" aria-hidden />
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={el.locked ? "Unlock layer" : "Lock layer"}
                      onClick={() => updateEl(el.id, { locked: !el.locked })}
                      className="cursor-pointer rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-800"
                    >
                      {el.locked ? (
                        <Lock className="h-3.5 w-3.5 text-amber-600" aria-hidden />
                      ) : (
                        <Unlock className="h-3.5 w-3.5" aria-hidden />
                      )}
                    </button>
                  </>
                )}
              </li>
            );
          })
        )}
      </ul>
    </div>,
    host,
  );
}

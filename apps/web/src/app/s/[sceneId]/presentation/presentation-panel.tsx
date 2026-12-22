"use client";
// Presentation (P3.5, plan 0001 step 3): the board's frames are the slides. The sidebar tab lists
// them in order with a thumbnail; editors reorder (stored in each frame's customData.sabbora.slide),
// rename, and make a frame from the selection. "Present" goes full screen in view + zen mode and
// fits each frame to the screen: ← → Space PageUp PageDown Home End move, Esc leaves.
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Frame,
  MonitorPlay,
  Pointer,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { orderFrames, slideNumber } from "../../../../lib/slides.ts";

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");
type El = ReturnType<ExcalidrawImperativeAPI["getSceneElements"]>[number];
type Slide = { id: string; name: string; version: number };

type Props = {
  api: ExcalidrawImperativeAPI;
  mod: ExcalidrawModule;
  canEdit: boolean;
  open: boolean;
  host: HTMLElement | null;
  /** the element that goes full screen while presenting (the board area) */
  stage: HTMLElement | null;
  onPresentingChange: (presenting: boolean) => void;
};

const slideOf = (f: El) => slideNumber(f);

const frameName = (f: El, i: number) =>
  (f as unknown as { name?: string | null }).name?.trim() || `Slide ${i + 1}`;

export function PresentationPanel({
  api,
  mod,
  canEdit,
  open,
  host,
  stage,
  onPresentingChange,
}: Props) {
  const [slides, setSlides] = useState<Slide[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [laser, setLaser] = useState(false);
  const before = useRef<Record<string, unknown> | null>(null);

  const frames = useCallback(
    () => orderFrames(api.getSceneElements().filter((e) => e.type === "frame") as El[]),
    [api],
  );

  // the list follows the board (frames added, renamed, moved)
  useEffect(() => {
    let last = "";
    const sync = () => {
      const fs = frames();
      const sig = fs.map((f) => `${f.id}:${f.version}`).join("|");
      if (sig === last) return;
      last = sig;
      setSlides(fs.map((f, i) => ({ id: f.id, name: frameName(f, i), version: f.version })));
    };
    sync();
    return api.onChange(sync);
  }, [api, frames]);

  /** writes the slide numbers of every frame in this order */
  const saveOrder = (ids: string[]) => {
    const at = new Map(ids.map((id, i) => [id, i]));
    api.updateScene({
      elements: api.getSceneElementsIncludingDeleted().map((e) => {
        const i = at.get(e.id);
        if (i === undefined || slideOf(e) === i) return e;
        const cd = (e.customData ?? {}) as { sabbora?: Record<string, unknown> };
        return mod.newElementWith(e, {
          customData: { ...cd, sabbora: { ...(cd.sabbora ?? {}), slide: i } },
        } as never);
      }),
      captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
    });
  };
  const move = (i: number, by: number) => {
    const ids = slides.map((s) => s.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j] as string, ids[i] as string];
    saveOrder(ids);
  };
  const rename = (id: string, name: string) => {
    api.updateScene({
      elements: api
        .getSceneElementsIncludingDeleted()
        .map((e) =>
          e.id === id ? mod.newElementWith(e, { name: name.trim() || null } as never) : e,
        ),
      captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
    });
  };

  /** a frame around the selection (with some room), the selected elements inside it */
  const frameFromSelection = () => {
    const s = api.getAppState();
    const all = api.getSceneElementsIncludingDeleted();
    const picked = all.filter(
      (e) => s.selectedElementIds[e.id] && !e.isDeleted && e.type !== "frame",
    );
    if (!picked.length) {
      api.setToast({ message: "Select what the slide should show first", duration: 3000 });
      return;
    }
    const [x1, y1, x2, y2] = mod.getCommonBounds(picked);
    const pad = 40;
    // 16:9 around the content, so slides look the same on screen
    let w = x2 - x1 + pad * 2;
    let h = y2 - y1 + pad * 2;
    if (w / h > 16 / 9) h = (w * 9) / 16;
    else w = (h * 16) / 9;
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const [frame] = mod.convertToExcalidrawElements([
      {
        type: "frame",
        children: [],
        x: cx - w / 2,
        y: cy - h / 2,
        width: w,
        height: h,
        name: `Slide ${slides.length + 1}`,
      },
    ] as never);
    if (!frame) return;
    const inside = new Set(picked.map((e) => e.id));
    // bound text goes with its container
    for (const e of all)
      if (e.type === "text" && e.containerId && inside.has(e.containerId)) inside.add(e.id);
    const first = all.findIndex((e) => inside.has(e.id));
    const next = all.map((e) =>
      inside.has(e.id) ? mod.newElementWith(e, { frameId: frame.id } as never) : e,
    );
    // the frame sits right below its content, like Excalidraw's own "Wrap in frame"
    next.splice(Math.max(0, first), 0, frame as El);
    api.updateScene({
      elements: mod.restoreElements(next as never, null),
      appState: { selectedElementIds: { [frame.id]: true } } as never,
      captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
    });
  };

  // ── present mode ──
  const show = useCallback(
    (i: number) => {
      const fs = frames();
      const f = fs[Math.max(0, Math.min(fs.length - 1, i))];
      if (!f) return;
      setCurrent(fs.indexOf(f));
      api.scrollToContent(f, {
        fitToViewport: true,
        viewportZoomFactor: 0.95,
        animate: true,
        duration: 350,
      });
    },
    [api, frames],
  );
  const start = async (from = 0) => {
    if (!frames().length) return;
    const s = api.getAppState();
    before.current = {
      scrollX: s.scrollX,
      scrollY: s.scrollY,
      zoom: s.zoom,
      zenModeEnabled: s.zenModeEnabled,
      openSidebar: s.openSidebar,
      frameRendering: s.frameRendering,
    };
    onPresentingChange(true);
    document.body.dataset.presenting = "true";
    api.updateScene({
      appState: {
        zenModeEnabled: true,
        openSidebar: null,
        selectedElementIds: {},
        // a slide shows its content, not the frame's border and name
        frameRendering: { enabled: true, clip: true, name: false, outline: false },
      } as never,
      captureUpdate: mod.CaptureUpdateAction.NEVER,
    });
    await stage?.requestFullscreen?.().catch(() => {});
    // the size changes when full screen kicks in: fit after it settles
    setTimeout(() => show(from), 120);
  };
  const stop = useCallback(() => {
    setCurrent(null);
    setLaser(false);
    delete document.body.dataset.presenting;
    onPresentingChange(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    api.setActiveTool({ type: "selection" });
    if (before.current)
      api.updateScene({
        appState: before.current as never,
        captureUpdate: mod.CaptureUpdateAction.NEVER,
      });
    before.current = null;
  }, [api, mod, onPresentingChange]);

  const presenting = current !== null;
  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const n = frames().length;
      const go = (i: number) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        show(i);
      };
      if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key)) go((current ?? 0) + 1);
      else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) go((current ?? 0) - 1);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(n - 1);
      else if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        stop();
      }
    };
    // leaving full screen with the browser's own Esc ends the presentation too
    const onFs = () => {
      if (!document.fullscreenElement) stop();
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("fullscreenchange", onFs);
    };
  }, [presenting, current, frames, show, stop]);
  useEffect(
    () => () => {
      delete document.body.dataset.presenting;
    },
    [],
  );

  const list = (
    <section
      aria-label="Presentation"
      data-testid="presentation-panel"
      className="flex h-full min-h-0 flex-col bg-surface"
    >
      <header className="flex items-center gap-2 border-b border-stone-100 px-3 py-2">
        <h2 className="text-sm font-semibold">Presentation</h2>
        <span className="text-xs text-stone-500">{slides.length}</span>
        <div className="flex-1" />
        <button
          type="button"
          data-testid="present-start"
          disabled={!slides.length}
          onClick={() => void start(0)}
          className="flex items-center gap-1 rounded bg-brand px-2 py-1 text-xs font-medium text-white hover:bg-brand-strong disabled:opacity-50"
        >
          <MonitorPlay className="h-3.5 w-3.5" aria-hidden /> Present
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {slides.length === 0 && (
          <p className="px-2 py-6 text-center text-sm text-stone-500">
            Every frame is a slide. Draw a frame (F), or select something and press “Frame from
            selection”.
          </p>
        )}
        {slides.map((s, i) => (
          <article
            key={s.id}
            data-testid="slide"
            className="group rounded-lg border border-stone-200 p-1.5 hover:border-brand"
          >
            <button
              type="button"
              title="Present from this slide"
              onClick={() => void start(i)}
              className="block w-full overflow-hidden rounded bg-stone-50"
            >
              <Thumb api={api} mod={mod} frameId={s.id} version={s.version} />
            </button>
            <div className="mt-1 flex items-center gap-1 text-xs">
              <span className="w-5 text-stone-400">{i + 1}</span>
              {renaming === s.id ? (
                <input
                  // biome-ignore lint/a11y/noAutofocus: opened on purpose by a double-click
                  autoFocus
                  defaultValue={s.name}
                  aria-label="Slide name"
                  className="min-w-0 flex-1 rounded border border-brand px-1 py-0.5"
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") {
                      rename(s.id, e.currentTarget.value);
                      setRenaming(null);
                    }
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  onBlur={(e) => {
                    rename(s.id, e.currentTarget.value);
                    setRenaming(null);
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-start font-medium"
                  title={canEdit ? "Double-click to rename" : s.name}
                  onDoubleClick={() => canEdit && setRenaming(s.id)}
                  onClick={() => {
                    const f = api.getSceneElements().find((e) => e.id === s.id);
                    if (f)
                      api.scrollToContent(f, {
                        fitToViewport: true,
                        viewportZoomFactor: 0.9,
                        animate: true,
                      });
                  }}
                >
                  {s.name}
                </button>
              )}
              {canEdit && (
                <span className="flex opacity-60 group-hover:opacity-100">
                  <button
                    type="button"
                    aria-label={`Move ${s.name} up`}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                    className="rounded p-0.5 hover:bg-stone-100 disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${s.name} down`}
                    disabled={i === slides.length - 1}
                    onClick={() => move(i, 1)}
                    className="rounded p-0.5 hover:bg-stone-100 disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </span>
              )}
            </div>
          </article>
        ))}
      </div>
      {canEdit && (
        <footer className="border-t border-stone-100 p-2">
          <button
            type="button"
            data-testid="frame-from-selection"
            onClick={frameFromSelection}
            className="flex w-full items-center justify-center gap-1 rounded border border-stone-200 py-1.5 text-xs text-stone-700 hover:bg-stone-50"
          >
            <Frame className="h-3.5 w-3.5" aria-hidden /> Frame from selection
          </button>
        </footer>
      )}
    </section>
  );

  const bar =
    presenting && stage ? (
      <div
        role="toolbar"
        aria-label="Presentation"
        data-testid="present-bar"
        className="absolute bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border border-stone-200 bg-surface px-2 py-1 text-sm shadow-lg"
      >
        <button
          type="button"
          aria-label="Previous slide"
          onClick={() => show((current ?? 0) - 1)}
          className="rounded-full p-1.5 hover:bg-stone-100"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="min-w-14 text-center tabular-nums" data-testid="present-counter">
          {(current ?? 0) + 1} / {slides.length}
        </span>
        <button
          type="button"
          aria-label="Next slide"
          onClick={() => show((current ?? 0) + 1)}
          className="rounded-full p-1.5 hover:bg-stone-100"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <span className="mx-1 h-4 w-px bg-stone-200" aria-hidden />
        <button
          type="button"
          aria-label="Laser pointer"
          aria-pressed={laser}
          onClick={() => {
            api.setActiveTool({ type: laser ? "selection" : "laser" });
            setLaser(!laser);
          }}
          className={`rounded-full p-1.5 ${laser ? "bg-red-50 text-red-600" : "hover:bg-stone-100"}`}
        >
          <Pointer className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Stop presenting"
          onClick={stop}
          className="rounded-full p-1.5 hover:bg-stone-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    ) : null;

  return (
    <>
      {open && host && createPortal(list, host)}
      {bar && stage && createPortal(bar, stage)}
    </>
  );
}

const thumbs = new Map<string, string>();
/** frame + board versions already drawn */
const drawn = new Set<string>();

/** the frame drawn small; redrawn when the board changes (debounced) */
const Thumb = memo(function Thumb({
  api,
  mod,
  frameId,
  version,
}: {
  api: ExcalidrawImperativeAPI;
  mod: ExcalidrawModule;
  frameId: string;
  version: number;
}) {
  const [svg, setSvg] = useState(() => thumbs.get(frameId) ?? "");
  const sceneVersion = useSceneVersion(api, mod);
  const key = useMemo(
    () => `${frameId}:${version}:${sceneVersion}`,
    [frameId, version, sceneVersion],
  );
  useEffect(() => {
    if (drawn.has(key)) return;
    let gone = false;
    const t = setTimeout(() => {
      const all = api.getSceneElements();
      const frame = all.find((e) => e.id === frameId);
      if (!frame) return;
      mod
        .exportToSvg({
          elements: all as never,
          exportingFrame: frame as never,
          files: api.getFiles(),
          appState: {
            exportBackground: true,
            viewBackgroundColor: api.getAppState().viewBackgroundColor,
          },
          exportPadding: 0,
          skipInliningFonts: true,
        })
        .then((el: SVGSVGElement) => {
          el.removeAttribute("width");
          el.removeAttribute("height");
          el.setAttribute("preserveAspectRatio", "xMidYMid meet");
          const html = el.outerHTML;
          thumbs.set(frameId, html);
          drawn.add(key);
          if (!gone) setSvg(html);
        })
        .catch(() => {});
    }, 400);
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [api, mod, frameId, key]);
  return (
    <span
      aria-hidden
      className="sab-slide-thumb flex aspect-video w-full items-center justify-center"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG produced by Excalidraw's exporter from the board
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
});

/** a number that changes when anything on the board changes (throttled to one per second) */
function useSceneVersion(api: ExcalidrawImperativeAPI, mod: ExcalidrawModule) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    let last = -1;
    const off = api.onChange(() => {
      if (t) return;
      t = setTimeout(() => {
        t = null;
        const now = mod.getSceneVersion(api.getSceneElementsIncludingDeleted());
        if (now !== last) {
          last = now;
          setV(now);
        }
      }, 1000);
    });
    return () => {
      off();
      if (t) clearTimeout(t);
    };
  }, [api, mod]);
  return v;
}

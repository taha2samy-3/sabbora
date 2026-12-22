"use client";
// Board notes (P1.13, ADR 0027): Markdown notes in a side panel, each linked to elements of the
// board. Linked elements get a small marker on the canvas; clicking a link jumps to the element.
// Inside a note, [label](#el=<id>) links jump to that object too ("Link to object" inserts one).
// Viewers read; editors write. Stored server-side (scene_notes), not in the scene JSON.
// Notes v2 (P1.16): each note has a direction, a color and labels; the board's legend says what
// each color means (e.g. red = Blocker); the list filters by color and label. The level (color)
// is how a note is classified, so inside a note a typed > [!NOTE] is a plain quote, not a
// second colored box (Markdown blocks on the board still show alerts).
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  DIAGRAM_LANGS,
  DIAGRAM_SELECTOR,
  diagramLang,
  renderDiagram,
} from "@sabbora/rich-blocks/diagram";
import { highlightCode } from "@sabbora/rich-blocks/highlight";
import { imageMarkdown } from "@sabbora/rich-blocks/images";
import { markdownToHtml, type TextDirection, toggleTask } from "@sabbora/rich-blocks/markdown";
import { mathCodes, renderMath } from "@sabbora/rich-blocks/math";
import { placeDiagram } from "@sabbora/rich-blocks/mermaid";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { uploadBoardImage } from "../../../../lib/board-images.ts";
import {
  elementIdFromHref,
  elementLinkMarkdown,
  linkedElementIds,
} from "../../../../lib/board-links.ts";
import { freeSpot } from "../../../../lib/library-core.ts";
import {
  DEFAULT_LEGEND,
  MAX_LEGEND_LENGTH,
  NOTE_COLOR_KEYS,
  type NoteColor,
  type NoteLegend,
  noteColorHex,
  parseLabels,
} from "../../../../lib/note-style.ts";
import type { NoteDto } from "../../../../lib/notes.ts";
import { fillOf, levelOfFill, markdownToPlain } from "../../../../lib/sticky-core.ts";
import { goToElement, insertAtCaret, elementLabel as label, pickElement } from "../board-links.ts";
import {
  fitStickyText,
  isSticky,
  OPEN_NOTE_EVENT,
  STICKY_SIZE,
  stickyElements,
  stickyNoteId,
  stickyText,
} from "../sticky-notes.tsx";

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");
type El = ReturnType<ExcalidrawImperativeAPI["getSceneElements"]>[number];
/** a sticky note on the board, as the Notes tab lists it */
type Sticky = { id: string; text: string; color: NoteColor | null; noteId: string | null };

type Props = {
  api: ExcalidrawImperativeAPI;
  /** Excalidraw's module: sticky notes are made and updated with it */
  mod?: ExcalidrawModule | null;
  sceneId: string;
  canEdit: boolean;
  /** commenters write notes and change their own (spec 04 §5.2) */
  canComment: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** where the list shows: the board sidebar's Notes tab (plan 0001); without it, a floating panel */
  host?: HTMLElement | null;
  onCount: (n: number) => void;
};
type Draft = {
  id: string | "new";
  body: string;
  elementIds: string[];
  preview: boolean;
  dir: TextDirection;
  color: NoteColor | null;
  /** labels as typed, comma separated */
  labels: string;
};
type Badge = { id: string; left: number; top: number; count: number; color: string };
const DIRS: TextDirection[] = ["auto", "rtl", "ltr"];
const colorName = (c: NoteColor) => c[0]?.toUpperCase() + c.slice(1);

const newDraft = (elementIds: string[]): Draft => ({
  id: "new",
  body: "",
  elementIds,
  preview: false,
  dir: "auto",
  color: null,
  labels: "",
});
const draftOf = (n: NoteDto): Draft => ({
  id: n.id,
  body: n.body,
  elementIds: n.elementIds,
  preview: false,
  dir: n.dir,
  color: n.color,
  labels: n.labels.join(", "),
});

/** sanitized Markdown; web links open in a new tab (no access back to this page), #el= links stay */
const noteHtml = (body: string, dir: TextDirection = "auto") =>
  markdownToHtml(body, dir, { alerts: false }).replace(
    /<a href="(?!#)/g,
    '<a target="_blank" rel="noopener noreferrer" href="',
  );

/** a note's HTML; diagram fences (mermaid, plantuml) become drawings, shown as <img> so nothing in them can run */
function NoteBody({
  html,
  className,
  dir,
  onTask,
}: {
  html: string;
  className: string;
  dir?: string;
  /** editors: a task checkbox was clicked (its index in the note, see toggleTask) */
  onTask?: (index: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const editable = Boolean(onTask);
  // task checkboxes come disabled from the renderer; editors can tick them
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when the HTML is replaced
  useEffect(() => {
    for (const box of Array.from(
      ref.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [],
    )) {
      box.disabled = !editable;
      if (editable)
        box.setAttribute("aria-label", box.checked ? "Mark as not done" : "Mark as done");
    }
  }, [html, editable]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when the HTML is replaced
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let live = true;
    const color = getComputedStyle(root).color;
    void highlightCode(root, false); // the notes panel is light
    for (const { code, display } of mathCodes(root)) {
      void renderMath(code.textContent ?? "", display, color).then((r) => {
        const target = display ? code.parentElement : code;
        if (!live || !target?.isConnected || !r.ok) return; // a bad formula stays as its code
        const img = document.createElement("img");
        img.className = display ? "note-math-display" : "note-math";
        img.alt = code.textContent ?? "";
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.svg)}`;
        img.style.width = `${r.width}ex`;
        if (!display) {
          img.style.height = `${r.height}ex`;
          img.style.verticalAlign = `${r.valign}ex`;
        }
        target.replaceWith(img);
      });
    }
    for (const code of Array.from(root.querySelectorAll(DIAGRAM_SELECTOR))) {
      const pre = code.parentElement as HTMLElement;
      const lang = diagramLang(code);
      void renderDiagram(lang, code.textContent ?? "", {
        look: "clean",
        fontFamily: "system-ui, sans-serif", // an <img> sees installed fonts only
        color,
      }).then((r) => {
        if (!live || !pre.isConnected) return;
        if (r.ok) {
          const img = document.createElement("img");
          img.className = "note-diagram";
          img.alt = `${DIAGRAM_LANGS[lang]} diagram`;
          img.width = Math.round(r.width);
          img.height = Math.round(r.height);
          img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
            placeDiagram(r.svg, 0, 0, r.width, r.height),
          )}`;
          pre.replaceWith(img);
        } else {
          const p = document.createElement("p");
          p.className = "note-diagram-error";
          p.textContent = `${DIAGRAM_LANGS[lang]}: ${r.error}`;
          pre.before(p);
        }
      });
    }
    return () => {
      live = false;
    };
  }, [html]);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the checkboxes inside are focusable and keyboard-operable
    // biome-ignore lint/a11y/noStaticElementInteractions: click delegation for the checkboxes inside
    <div
      ref={ref}
      className={className}
      dir={dir}
      onClick={(e) => {
        const box = e.target as HTMLElement;
        if (!onTask || !(box instanceof HTMLInputElement) || box.type !== "checkbox") return;
        e.preventDefault(); // the new body re-renders it
        const all = Array.from(ref.current?.querySelectorAll('input[type="checkbox"]') ?? []);
        onTask(all.indexOf(box));
      }}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized by markdownToHtml (GitHub allowlist)
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

const ago = (iso: string) => {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
};

async function call<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const msg = ((await res.json().catch(() => ({}))) as { error?: string }).error;
    throw new Error(msg ?? `request failed (${res.status})`);
  }
  return (res.status === 204 ? null : await res.json()) as T;
}

export function NotesPanel({
  api,
  sceneId,
  canEdit,
  canComment,
  open,
  onOpenChange,
  onCount,
  host,
  mod,
}: Props) {
  const [notes, setNotes] = useState<NoteDto[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** images pasted or dropped into a note: uploaded as board files, linked in the Markdown (ADR 0038) */
  const pasteImages = (list: FileList, at: number) => {
    const files = Array.from(list).filter((f) => f.type.startsWith("image/"));
    if (!files.length || !canEdit) return false;
    for (const file of files) {
      const tag = `![Uploading ${file.name.replace(/[[\]\\]/g, "")} ${Math.random().toString(36).slice(2, 7)}…]()`;
      setDraft((d) =>
        d ? { ...d, body: `${d.body.slice(0, at)}${tag}\n${d.body.slice(at)}` } : d,
      );
      const swap = (to: string) =>
        setDraft((d) => (d ? { ...d, body: d.body.replace(tag, to) } : d));
      uploadBoardImage(sceneId, file).then(
        (path) => swap(imageMarkdown(file.name, path)),
        (err: unknown) =>
          swap(`[upload failed: ${file.name} (${(err as Error)?.message ?? "error"})]`),
      );
    }
    return true;
  };
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [badges, setBadges] = useState<Badge[]>([]);
  const [legend, setLegend] = useState<NoteLegend>({});
  const [legendDraft, setLegendDraft] = useState<NoteLegend | null>(null);
  const [colorFilter, setColorFilter] = useState<(NoteColor | "none")[]>([]);
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  const [, setTick] = useState(0); // re-label chips when the scene changes
  const base = `/api/scenes/${sceneId}/notes`;
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const panelRef = useRef<HTMLElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [picking, setPicking] = useState(false);
  const cancelPick = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelPick.current?.(), []);

  useEffect(() => {
    const load = () =>
      call<{ notes: NoteDto[]; legend: NoteLegend }>(base, "GET")
        .then((r) => {
          setNotes(r.notes);
          setLegend(r.legend);
        })
        .catch((e) => setError((e as Error).message));
    void load();
    // someone else changed the notes (realtime "board-event")
    const onEvent = (e: Event) => {
      if ((e as CustomEvent<{ kind?: string }>).detail?.kind === "notes") void load();
    };
    window.addEventListener("sab:board-event", onEvent);
    return () => window.removeEventListener("sab:board-event", onEvent);
  }, [base]);
  useEffect(() => onCount(notes.length), [notes.length, onCount]);

  // element id → number of notes linking it, and the color of the first one
  const linkCount = useMemo(() => {
    const m = new Map<string, { count: number; color: string }>();
    for (const n of notes)
      for (const id of n.elementIds) {
        const cur = m.get(id);
        m.set(id, { count: (cur?.count ?? 0) + 1, color: cur?.color ?? noteColorHex(n.color) });
      }
    return m;
  }, [notes]);

  // track selection and keep markers on their elements. Polled every frame (cheap: a string
  // compare) rather than only on onChange, so markers never lag behind a scroll or zoom.
  useEffect(() => {
    let frame = 0;
    let last = "";
    const update = () => {
      frame = requestAnimationFrame(update);
      const s = api.getAppState();
      const all = api.getSceneElements();
      const ids = Object.keys(s.selectedElementIds).filter((id) => s.selectedElementIds[id]);
      let sig = `${s.scrollX},${s.scrollY},${s.zoom.value},${all.length},${ids.join()}`;
      for (const e of all) if (linkCount.has(e.id)) sig += `|${e.id}:${e.version}`;
      if (sig === last) return;
      last = sig;
      setSelected((prev) => (prev.join() === ids.join() ? prev : ids));
      const z = s.zoom.value;
      const next: Badge[] = [];
      for (const e of all) {
        const link = linkCount.get(e.id);
        if (!link) continue;
        next.push({
          id: e.id,
          ...link,
          left: (e.x + e.width + s.scrollX) * z - 9,
          top: (e.y + s.scrollY) * z - 9,
        });
      }
      setBadges(next);
      setTick((t) => t + 1);
    };
    update();
    return () => cancelAnimationFrame(frame);
  }, [api, linkCount]);

  const elementById = (id: string) => api.getSceneElements().find((e) => e.id === id);

  const goTo = useCallback((id: string) => goToElement(api, id), [api]);

  // clicking a #el= link inside a note jumps to the object instead of changing the URL
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !panelRef.current?.contains(a)) return;
      const id = elementIdFromHref(a.getAttribute("href"));
      if (!id) return;
      e.preventDefault();
      goTo(id);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [goTo]);

  /** "Link to object": click something on the board, get [label](#el=id) at the caret */
  const startPick = (d: Draft) => {
    cancelPick.current?.();
    setPicking(true);
    const stop = pickElement(api, (picked) => {
      cancelPick.current = null;
      setPicking(false);
      if (!picked) return;
      const { value, caret } = insertAtCaret(
        textareaRef.current,
        d.body,
        elementLinkMarkdown(label(picked), picked.id),
      );
      setDraft({
        ...d,
        preview: false,
        body: value,
        elementIds: [...new Set([...d.elementIds, picked.id])],
      });
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(caret, caret);
      });
    });
    cancelPick.current = () => {
      stop();
      cancelPick.current = null;
      setPicking(false);
    };
  };

  const showNote = useCallback(
    (noteId: string) => {
      onOpenChange(true);
      setFocus(noteId);
      requestAnimationFrame(() =>
        cardRefs.current.get(noteId)?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
      );
    },
    [onOpenChange],
  );

  // ── sticky notes: the same notes, seen on the board (plan 0001) ──
  const [stickies, setStickies] = useState<Sticky[]>([]);
  useEffect(() => {
    let last = "";
    const sync = () => {
      const all = api.getSceneElements() as El[];
      const rects = all.filter((e) => isSticky(e));
      let sig = "";
      for (const r of rects) sig += `${r.id}:${r.version}:${r.backgroundColor}|`;
      for (const e of all) if (e.type === "text" && e.containerId) sig += `${e.version},`;
      if (sig === last) return;
      last = sig;
      setStickies(
        rects.map((r) => ({
          id: r.id,
          text: stickyText(all, r),
          color: levelOfFill(r.backgroundColor),
          noteId: stickyNoteId(r),
        })),
      );
    };
    sync();
    return api.onChange(sync);
  }, [api]);
  const stickyOf = (noteId: string) => stickies.find((x) => x.noteId === noteId);

  /** rewrite the sticky pinned from a note: its text and its level color */
  const syncSticky = (note: NoteDto) => {
    if (!mod || !canEdit) return;
    const all = api.getSceneElementsIncludingDeleted() as El[];
    const rect = all.find((e) => !e.isDeleted && isSticky(e) && stickyNoteId(e) === note.id);
    if (!rect) return;
    const text = markdownToPlain(note.body) || " ";
    const fill = fillOf(note.color);
    const label = all.find((e) => e.type === "text" && e.containerId === rect.id && !e.isDeleted);
    if (stickyText(all, rect) === text && rect.backgroundColor === fill) return;
    const family =
      (label as unknown as { fontFamily?: number } | undefined)?.fontFamily ??
      api.getAppState().currentItemFontFamily;
    const fit = fitStickyText(mod, text, family);
    let next: El[];
    if (label) {
      next = all.map((e) =>
        e.id === rect.id
          ? mod.newElementWith(e, { backgroundColor: fill } as never)
          : e.id === label.id
            ? mod.newElementWith(e, {
                text: fit.text,
                originalText: text,
                fontSize: fit.size,
                lineHeight: 1.25,
                textAlign: "center",
                verticalAlign: "middle",
                // the size of the wrapped text, centered in the sticky (Excalidraw draws text
                // only inside its own box, so a stale height would cut lines off)
                width: fit.width,
                height: fit.height,
                x: rect.x + (rect.width - fit.width) / 2,
                y: rect.y + (rect.height - fit.height) / 2,
              } as never)
            : e,
      );
    } else {
      // the sticky has no text yet: make one bound to it
      const [made] = mod.convertToExcalidrawElements([
        {
          type: "text",
          x: rect.x,
          y: rect.y,
          text: fit.text,
          fontSize: fit.size,
          fontFamily: family,
          containerId: rect.id,
          textAlign: "center",
          verticalAlign: "middle",
          groupIds: rect.groupIds,
        },
      ] as never) as El[];
      if (!made) return;
      next = [
        ...all.map((e) =>
          e.id === rect.id
            ? mod.newElementWith(e, {
                backgroundColor: fill,
                boundElements: [...(e.boundElements ?? []), { id: made.id, type: "text" }],
              } as never)
            : e,
        ),
        made,
      ];
    }
    api.updateScene({
      // restore gives a new bound text a valid index after its sticky
      elements: label ? next : mod.restoreElements(next as never, null),
      captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
    });
  };

  /** "Pin on board": a sticky that shows this note, near the middle of the view */
  const pinOnBoard = async (n: NoteDto) => {
    if (!mod || !canEdit) return;
    const st = api.getAppState();
    const cx = -st.scrollX + st.width / 2 / st.zoom.value;
    const cy = -st.scrollY + st.height / 2 / st.zoom.value;
    const spot = freeSpot(
      api.getSceneElements(),
      cx - STICKY_SIZE / 2,
      cy - STICKY_SIZE / 2,
      STICKY_SIZE,
      STICKY_SIZE,
    );
    const fit = fitStickyText(mod, markdownToPlain(n.body) || " ", st.currentItemFontFamily);
    const added = stickyElements(mod, spot, {
      fill: fillOf(n.color),
      date: new Date(n.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
      fontFamily: st.currentItemFontFamily,
      text: fit.text,
      fontSize: fit.size,
      noteId: n.id,
    });
    const rect = added[0];
    if (!rect) return;
    api.updateScene({
      elements: mod.restoreElements(
        [...api.getSceneElementsIncludingDeleted(), ...added] as never,
        null,
        { refreshDimensions: true },
      ),
      captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
    });
    // linked like any element: the note's marker sits on its sticky
    try {
      const { note } = await call<{ note: NoteDto }>(`${base}/${n.id}`, "PATCH", {
        elementIds: [...new Set([...n.elementIds, rect.id])],
      });
      setNotes((ns) => ns.map((x) => (x.id === note.id ? note : x)));
    } catch (e) {
      setError((e as Error).message);
    }
    goToElement(api, rect.id);
  };

  /** "Make it a note": a full note (Markdown, levels, links) that the sticky then shows */
  const makeNote = async (st: Sticky) => {
    if (!mod) return;
    try {
      const { note } = await call<{ note: NoteDto }>(base, "POST", {
        body: st.text,
        color: st.color,
        elementIds: [st.id],
      });
      setNotes((ns) => [...ns, note]);
      if (canEdit)
        api.updateScene({
          elements: api.getSceneElementsIncludingDeleted().map((e) => {
            if (e.id !== st.id) return e;
            const cd = (e.customData ?? {}) as { sabbora?: Record<string, unknown> };
            return mod.newElementWith(e, {
              customData: { ...cd, sabbora: { ...(cd.sabbora ?? {}), noteId: note.id } },
            } as never);
          }),
          captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
        });
      showNote(note.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // double-clicking a linked sticky opens its note
  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ noteId?: string }>).detail?.noteId;
      const n = notes.find((x) => x.id === id);
      if (!n) return;
      showNote(n.id);
      if (canEdit || n.mine) setDraft(draftOf(n));
    };
    window.addEventListener(OPEN_NOTE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_NOTE_EVENT, onOpen);
  }, [notes, showNote, canEdit]);

  const save = async () => {
    if (!draft) return;
    setError(null);
    try {
      // objects linked from the text count as linked to the note
      const payload = {
        body: draft.body,
        elementIds: [...new Set([...draft.elementIds, ...linkedElementIds(draft.body)])],
        dir: draft.dir,
        color: draft.color,
        labels: parseLabels(draft.labels),
      };
      if (draft.id === "new") {
        const { note } = await call<{ note: NoteDto }>(base, "POST", payload);
        setNotes((ns) => [...ns, note]);
        setFocus(note.id);
      } else {
        const { note } = await call<{ note: NoteDto }>(`${base}/${draft.id}`, "PATCH", payload);
        setNotes((ns) => ns.map((n) => (n.id === note.id ? note : n)));
        syncSticky(note);
      }
      setDraft(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  /** tick a task in a saved note: shown at once, then saved */
  const toggleNoteTask = async (n: NoteDto, index: number) => {
    const body = toggleTask(n.body, index);
    if (body === null) return;
    setNotes((ns) => ns.map((x) => (x.id === n.id ? { ...x, body } : x)));
    try {
      const { note } = await call<{ note: NoteDto }>(`${base}/${n.id}`, "PATCH", { body });
      setNotes((ns) => ns.map((x) => (x.id === note.id ? note : x)));
      syncSticky(note);
    } catch (e) {
      setNotes((ns) => ns.map((x) => (x.id === n.id ? { ...x, body: n.body } : x)));
      setError((e as Error).message);
    }
  };

  const linkSelection = async (n: NoteDto) => {
    const ids = [...new Set([...n.elementIds, ...selected])];
    try {
      const { note } = await call<{ note: NoteDto }>(`${base}/${n.id}`, "PATCH", {
        elementIds: ids,
      });
      setNotes((ns) => ns.map((x) => (x.id === note.id ? note : x)));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (n: NoteDto) => {
    if (!window.confirm("Delete this note?")) return;
    try {
      await call(`${base}/${n.id}`, "DELETE");
      setNotes((ns) => ns.filter((x) => x.id !== n.id));
      // its sticky stays on the board as a plain sticky
      if (mod && canEdit && stickyOf(n.id))
        api.updateScene({
          elements: api.getSceneElementsIncludingDeleted().map((e) => {
            if (stickyNoteId(e) !== n.id) return e;
            const cd = (e.customData ?? {}) as { sabbora?: Record<string, unknown> };
            return mod.newElementWith(e, {
              customData: { ...cd, sabbora: { ...(cd.sabbora ?? {}), noteId: null } },
            } as never);
          }),
          captureUpdate: mod.CaptureUpdateAction.IMMEDIATELY,
        });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const saveLegend = async () => {
    if (!legendDraft) return;
    try {
      const r = await call<{ legend: NoteLegend }>(`${base}/legend`, "PUT", {
        legend: legendDraft,
      });
      setLegend(r.legend);
      setLegendDraft(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // what the filter bar offers: colors and labels in use
  const usedColors = useMemo(
    () => NOTE_COLOR_KEYS.filter((c) => notes.some((n) => n.color === c)),
    [notes],
  );
  const usedLabels = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of notes)
      for (const l of n.labels) if (!m.has(l.toLowerCase())) m.set(l.toLowerCase(), l);
    return [...m.values()].sort((a, b) => a.localeCompare(b));
  }, [notes]);
  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  // filtered (any chosen color AND any chosen label), notes linked to the selection first
  const ordered = useMemo(() => {
    const sel = new Set(selected);
    const hits = (n: NoteDto) => n.elementIds.some((id) => sel.has(id));
    return notes
      .filter(
        (n) =>
          (!colorFilter.length || colorFilter.includes(n.color ?? "none")) &&
          (!labelFilter.length ||
            labelFilter.some((l) => n.labels.some((x) => x.toLowerCase() === l.toLowerCase()))),
      )
      .sort((a, b) => Number(hits(b)) - Number(hits(a)));
  }, [notes, selected, colorFilter, labelFilter]);
  // stickies not pinned from a note, through the same color filter
  const loose = stickies.filter(
    (st) =>
      (!st.noteId || !notes.some((n) => n.id === st.noteId)) &&
      (!colorFilter.length || colorFilter.includes(st.color ?? "none")) &&
      !labelFilter.length,
  );
  const linkedToSelection = (n: NoteDto) => n.elementIds.some((id) => selected.includes(id));

  const chip = (id: string, onRemove?: () => void) => {
    const e = elementById(id);
    return (
      <span
        key={id}
        className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
          e
            ? "border-[#6965db]/30 bg-[#6965db]/5 text-[#4a47b1]"
            : "border-stone-200 text-stone-400 line-through"
        }`}
      >
        <button
          type="button"
          className="truncate"
          disabled={!e}
          onClick={() => goTo(id)}
          title={e ? "Go to element" : "This element was deleted"}
        >
          {label(e)}
        </button>
        {onRemove && (
          <button
            type="button"
            aria-label={`Unlink ${label(e)}`}
            onClick={onRemove}
            className="text-stone-400 hover:text-stone-700"
          >
            ×
          </button>
        )}
      </span>
    );
  };

  const editor = (d: Draft) => (
    <div
      className="space-y-2 rounded-lg border border-[#6965db] bg-surface p-2"
      data-testid="note-editor"
    >
      <div className="flex gap-1 text-xs">
        {(["Write", "Preview"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setDraft({ ...d, preview: t === "Preview" })}
            className={`rounded px-2 py-0.5 ${d.preview === (t === "Preview") ? "bg-stone-100 font-medium" : "text-stone-500"}`}
          >
            {t}
          </button>
        ))}
      </div>
      {d.preview ? (
        <NoteBody className="note-md min-h-24 text-sm" html={noteHtml(d.body, d.dir)} />
      ) : (
        <textarea
          ref={textareaRef}
          // biome-ignore lint/a11y/noAutofocus: the user just asked to write a note
          autoFocus
          dir={d.dir}
          aria-label="Note (Markdown)"
          value={d.body}
          onChange={(e) => setDraft({ ...d, body: e.target.value })}
          onPaste={(e) => {
            if (pasteImages(e.clipboardData.files, e.currentTarget.selectionStart))
              e.preventDefault();
          }}
          onDrop={(e) => {
            if (pasteImages(e.dataTransfer.files, e.currentTarget.selectionStart))
              e.preventDefault();
          }}
          onKeyDown={(e) => {
            e.stopPropagation(); // keep Excalidraw shortcuts out
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void save();
            if (e.key === "Escape") setDraft(null);
          }}
          rows={8}
          placeholder={
            "# Note\n- [ ] something to check\n\nMarkdown works here. Paste or drop images."
          }
          className="w-full resize-y rounded border border-stone-200 p-2 font-mono text-xs outline-none focus:border-[#6965db]"
        />
      )}
      <div className="flex flex-wrap items-center gap-1 text-[11px]">
        <span className="w-16 text-stone-500">Color</span>
        {([null, ...NOTE_COLOR_KEYS] as (NoteColor | null)[]).map((c) => {
          const level = c ? (legend[c] ?? colorName(c)) : "No level";
          return (
            <button
              key={c ?? "none"}
              type="button"
              aria-pressed={d.color === c}
              aria-label={`Color: ${c ? colorName(c) : "Default"} (${level})`}
              title={level}
              onClick={() => setDraft({ ...d, color: c })}
              className={`h-5 w-5 rounded-full ring-offset-1 ${d.color === c ? "ring-2 ring-stone-700" : "hover:ring-2 hover:ring-stone-300"}`}
              style={{ background: noteColorHex(c) }}
            />
          );
        })}
        {/* the color gives the level */}
        <span
          data-testid="note-level"
          className="ms-1 font-medium"
          style={{ color: d.color ? noteColorHex(d.color) : undefined }}
        >
          {d.color ? (legend[d.color] ?? colorName(d.color)) : "No level"}
        </span>
      </div>
      <div className="flex items-center gap-1 text-[11px]">
        <span className="w-16 text-stone-500">Direction</span>
        {DIRS.map((x) => (
          <button
            key={x}
            type="button"
            aria-pressed={d.dir === x}
            aria-label={`Note direction: ${x}`}
            onClick={() => setDraft({ ...d, dir: x })}
            className={`rounded px-2 py-0.5 ${d.dir === x ? "bg-[#6965db] text-white" : "text-stone-600 hover:bg-stone-100"}`}
          >
            {x === "auto" ? "Auto" : x.toUpperCase()}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-1 text-[11px]">
        <span className="w-16 text-stone-500">Labels</span>
        <input
          dir="auto"
          list="note-labels"
          value={d.labels}
          onChange={(e) => setDraft({ ...d, labels: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void save();
            if (e.key === "Escape") setDraft(null);
          }}
          placeholder="bug, design, needs review"
          className="min-w-0 flex-1 rounded border border-stone-200 px-2 py-1 outline-none focus:border-[#6965db]"
        />
        <datalist id="note-labels">
          {usedLabels.map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>
      </label>
      <div className="flex flex-wrap gap-1">
        {d.elementIds.map((id) =>
          chip(id, () => setDraft({ ...d, elementIds: d.elementIds.filter((x) => x !== id) })),
        )}
        {selected.some((id) => !d.elementIds.includes(id)) && (
          <button
            type="button"
            className="rounded-full border border-dashed border-stone-300 px-2 py-0.5 text-[11px] text-stone-600 hover:bg-stone-50"
            onClick={() =>
              setDraft({ ...d, elementIds: [...new Set([...d.elementIds, ...selected])] })
            }
          >
            + Link selection ({selected.length})
          </button>
        )}
        <button
          type="button"
          data-testid="link-to-object"
          className={`rounded-full border px-2 py-0.5 text-[11px] ${
            picking
              ? "border-[#6965db] bg-[#6965db] text-white"
              : "border-dashed border-stone-300 text-stone-600 hover:bg-stone-50"
          }`}
          onClick={() => (picking ? cancelPick.current?.() : startPick(d))}
          title="Insert a link that jumps to an object on the board"
        >
          {picking ? "Click an object… (Esc)" : "🔗 Link to object"}
        </button>
      </div>
      <div className="flex justify-end gap-2 text-xs">
        <button
          type="button"
          onClick={() => setDraft(null)}
          className="rounded px-2 py-1 text-stone-600 hover:bg-stone-100"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void save()}
          className="rounded bg-[#6965db] px-3 py-1 text-white hover:bg-[#5753c9]"
        >
          Save
        </button>
      </div>
    </div>
  );

  const portal = (node: ReactNode) => (host ? createPortal(node, host) : node);

  return (
    <>
      {/* markers on linked elements */}
      <div className="pointer-events-none absolute inset-0 z-[4] overflow-hidden">
        {badges.map((b) => (
          <button
            key={b.id}
            type="button"
            data-testid="note-marker"
            title={`${b.count} note${b.count > 1 ? "s" : ""}`}
            onClick={() => {
              const n = notes.find((x) => x.elementIds.includes(b.id));
              api.updateScene({ appState: { selectedElementIds: { [b.id]: true } } });
              if (n) showNote(n.id);
            }}
            className="pointer-events-auto absolute flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-semibold text-white shadow ring-2 ring-surface"
            style={{ left: b.left, top: b.top, background: b.color }}
          >
            {b.count}
          </button>
        ))}
      </div>

      {open &&
        (host === undefined || host) &&
        portal(
          <aside
            ref={panelRef}
            aria-label="Notes"
            data-testid="notes-panel"
            className={
              host
                ? "flex h-full min-h-0 flex-col bg-surface"
                : "absolute top-0 right-0 bottom-0 z-20 flex w-[360px] max-w-full flex-col border-l border-stone-200 bg-surface shadow-xl"
            }
          >
            <header className="flex items-center gap-2 border-b border-stone-100 px-3 py-2">
              <h2 className="text-sm font-semibold">Notes</h2>
              <span className="text-xs text-stone-500">{notes.length}</span>
              <div className="flex-1" />
              {canComment && !draft && (
                <button
                  type="button"
                  onClick={() => setDraft(newDraft(selected))}
                  className="rounded bg-[#6965db] px-2 py-1 text-xs text-white hover:bg-[#5753c9]"
                >
                  New note{selected.length ? " for selection" : ""}
                </button>
              )}
              <button
                type="button"
                data-testid="notes-legend-toggle"
                aria-expanded={!!legendDraft}
                onClick={() => setLegendDraft(legendDraft ? null : { ...legend })}
                title="The levels a note can have on this board, and their colors"
                className="rounded px-2 py-1 text-xs text-stone-600 hover:bg-stone-100"
              >
                Levels
              </button>
              {!host && (
                <button
                  type="button"
                  aria-label="Close notes"
                  onClick={() => onOpenChange(false)}
                  className="rounded px-2 py-1 text-stone-500 hover:bg-stone-100"
                >
                  ×
                </button>
              )}
            </header>
            {error && (
              <p className="bg-red-50 px-3 py-1.5 text-xs text-red-700" role="alert">
                {error}
              </p>
            )}
            {legendDraft && (
              <section
                data-testid="notes-legend"
                aria-label="Levels"
                className="space-y-1 border-b border-stone-100 bg-stone-50 px-3 py-2 text-xs"
              >
                <p className="text-[11px] text-stone-500">
                  Levels on this board: rename any of them
                </p>
                {NOTE_COLOR_KEYS.map((c) => (
                  <div key={c} className="flex items-center gap-2">
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded-full"
                      style={{ background: noteColorHex(c) }}
                    />
                    <span className="w-14 text-stone-600">{colorName(c)}</span>
                    {canEdit ? (
                      <input
                        dir="auto"
                        aria-label={`Level name for ${colorName(c)}`}
                        maxLength={MAX_LEGEND_LENGTH}
                        value={legendDraft[c] ?? ""}
                        onChange={(e) => setLegendDraft({ ...legendDraft, [c]: e.target.value })}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Enter") void saveLegend();
                          if (e.key === "Escape") setLegendDraft(null);
                        }}
                        placeholder={DEFAULT_LEGEND[c]}
                        className="min-w-0 flex-1 rounded border border-stone-200 bg-surface px-2 py-0.5 outline-none focus:border-[#6965db]"
                      />
                    ) : (
                      <span dir="auto" className="text-stone-800">
                        {legend[c] ?? "—"}
                      </span>
                    )}
                  </div>
                ))}
                {canEdit && (
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setLegendDraft(null)}
                      className="rounded px-2 py-0.5 text-stone-600 hover:bg-stone-200"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveLegend()}
                      className="rounded bg-[#6965db] px-3 py-0.5 text-white hover:bg-[#5753c9]"
                    >
                      Save levels
                    </button>
                  </div>
                )}
              </section>
            )}
            {(usedColors.length > 0 || usedLabels.length > 0) && (
              <div
                data-testid="notes-filter"
                className="flex flex-wrap items-center gap-1 border-b border-stone-100 px-3 py-1.5 text-[11px]"
              >
                <span className="text-stone-500">Filter</span>
                {usedColors.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={colorFilter.includes(c)}
                    aria-label={`Filter level: ${legend[c] ?? colorName(c)}`}
                    onClick={() => setColorFilter((f) => toggle(f, c))}
                    className={`flex items-center gap-1 rounded-full border px-1.5 py-0.5 ${colorFilter.includes(c) ? "border-stone-700 bg-stone-100" : "border-stone-200 hover:bg-stone-50"}`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ background: noteColorHex(c) }}
                    />
                    {legend[c] ?? colorName(c)}
                  </button>
                ))}
                {usedLabels.map((l) => (
                  <button
                    key={l}
                    type="button"
                    dir="auto"
                    aria-pressed={labelFilter.includes(l)}
                    aria-label={`Filter label: ${l}`}
                    onClick={() => setLabelFilter((f) => toggle(f, l))}
                    className={`rounded-full border px-1.5 py-0.5 ${labelFilter.includes(l) ? "border-stone-700 bg-stone-100" : "border-stone-200 hover:bg-stone-50"}`}
                  >
                    #{l}
                  </button>
                ))}
                {(colorFilter.length > 0 || labelFilter.length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setColorFilter([]);
                      setLabelFilter([]);
                    }}
                    className="ms-auto text-stone-500 underline hover:text-stone-800"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {draft?.id === "new" && editor(draft)}
              {ordered.length === 0 && notes.length > 0 && !draft && (
                <p className="py-8 text-center text-sm text-stone-500">
                  No notes match the filter.
                </p>
              )}
              {notes.length === 0 && !draft && (
                <p className="py-8 text-center text-sm text-stone-500">
                  No notes yet.
                  {canComment && " Select something on the board, then “New note” to link it."}
                </p>
              )}
              {ordered.map((n) =>
                draft?.id === n.id ? (
                  <div key={n.id}>{editor(draft)}</div>
                ) : (
                  <article
                    key={n.id}
                    ref={(el) => {
                      if (el) cardRefs.current.set(n.id, el);
                      else cardRefs.current.delete(n.id);
                    }}
                    data-testid="note-card"
                    data-color={n.color ?? "default"}
                    style={{ borderInlineStartColor: noteColorHex(n.color) }}
                    className={`rounded-lg border border-s-4 p-3 ${
                      focus === n.id || linkedToSelection(n)
                        ? "border-[#6965db] ring-2 ring-[#6965db]/15"
                        : "border-stone-200"
                    }`}
                  >
                    {(n.color || n.labels.length > 0) && (
                      <div className="mb-1.5 flex flex-wrap items-center gap-1 text-[11px]">
                        {n.color && (
                          <span
                            className="font-medium"
                            style={{ color: noteColorHex(n.color) }}
                            data-testid="note-meaning"
                          >
                            {legend[n.color] ?? colorName(n.color)}
                          </span>
                        )}
                        {n.labels.map((l) => (
                          <button
                            key={l}
                            type="button"
                            dir="auto"
                            data-testid="note-label"
                            title="Show notes with this label"
                            onClick={() => setLabelFilter((f) => (f.includes(l) ? f : [...f, l]))}
                            className={`rounded-full px-1.5 py-0.5 ${labelFilter.some((x) => x.toLowerCase() === l.toLowerCase()) ? "bg-stone-800 text-stone-50" : "bg-stone-100 text-stone-700 hover:bg-stone-200"}`}
                          >
                            #{l}
                          </button>
                        ))}
                      </div>
                    )}
                    <NoteBody
                      className="note-md text-sm"
                      dir={n.dir === "auto" ? undefined : n.dir}
                      html={n.body.trim() ? noteHtml(n.body, n.dir) : "<p><em>Empty note</em></p>"}
                      onTask={canEdit || n.mine ? (i) => void toggleNoteTask(n, i) : undefined}
                    />
                    {n.elementIds.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {n.elementIds.map((id) => chip(id))}
                      </div>
                    )}
                    <footer className="mt-2 flex items-center gap-2 text-[11px] text-stone-500">
                      <span className="truncate">
                        {n.updatedBy ?? n.createdBy ?? "Someone"} · {ago(n.updatedAt)}
                      </span>
                      <div className="flex-1" />
                      {(canEdit || n.mine) && (
                        <>
                          {selected.some((id) => !n.elementIds.includes(id)) && (
                            <button
                              type="button"
                              onClick={() => void linkSelection(n)}
                              className="hover:text-stone-800"
                            >
                              Link selection
                            </button>
                          )}
                          {stickyOf(n.id) ? (
                            <button
                              type="button"
                              data-testid="note-on-board"
                              title="This note is pinned on the board as a sticky"
                              onClick={() => goToElement(api, stickyOf(n.id)?.id ?? "")}
                              className="hover:text-stone-800"
                            >
                              On board
                            </button>
                          ) : (
                            canEdit &&
                            mod && (
                              <button
                                type="button"
                                data-testid="note-pin"
                                onClick={() => void pinOnBoard(n)}
                                className="hover:text-stone-800"
                              >
                                Pin on board
                              </button>
                            )
                          )}
                          <button
                            type="button"
                            onClick={() => setDraft(draftOf(n))}
                            className="hover:text-stone-800"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void remove(n)}
                            className="hover:text-red-700"
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </footer>
                  </article>
                ),
              )}
              {loose.length > 0 && (
                <section
                  aria-label="Sticky notes on the board"
                  data-testid="notes-stickies"
                  className="space-y-2 pt-2"
                >
                  <h3 className="text-[11px] font-semibold tracking-wide text-stone-500 uppercase">
                    On the board · {loose.length}
                  </h3>
                  {loose.map((st) => (
                    <article
                      key={st.id}
                      data-testid="sticky-card"
                      className="rounded-lg border border-stone-200 p-2.5"
                      style={{ background: `${fillOf(st.color)}66` }}
                    >
                      {st.color && (
                        <p
                          className="mb-1 text-[11px] font-medium"
                          style={{ color: noteColorHex(st.color) }}
                        >
                          {legend[st.color] ?? colorName(st.color)}
                        </p>
                      )}
                      <p dir="auto" className="line-clamp-4 text-sm whitespace-pre-wrap">
                        {st.text.trim() || <em className="text-stone-400">Empty sticky</em>}
                      </p>
                      <footer className="mt-1.5 flex justify-end gap-2 text-[11px] text-stone-500">
                        <button
                          type="button"
                          onClick={() => goToElement(api, st.id)}
                          className="hover:text-stone-800"
                        >
                          Show
                        </button>
                        {canComment && mod && (
                          <button
                            type="button"
                            data-testid="sticky-make-note"
                            title="A full note (Markdown, levels, links) that this sticky shows"
                            onClick={() => void makeNote(st)}
                            className="hover:text-stone-800"
                          >
                            Make it a note
                          </button>
                        )}
                      </footer>
                    </article>
                  ))}
                </section>
              )}
            </div>
          </aside>,
        )}
    </>
  );
}

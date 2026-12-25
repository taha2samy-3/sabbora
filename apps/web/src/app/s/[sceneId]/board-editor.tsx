"use client";
// The board editor (P1.2–P1.4): Excalidraw + autosave + image files + thumbnails.
import { LibrarySearch } from "./library-search.tsx";
import { useLibrarySync } from "./library-sync.ts";
import { appStateSig, orderChanged } from "./save-helpers.ts";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { setDiagramEndpoint } from "@sabbora/rich-blocks/diagram";
import { registerArabicFonts } from "@sabbora/rich-blocks/fonts";
import type { Role } from "@sabbora/shared";
import {
  ArrowLeft,
  BookOpenText,
  ChevronRight,
  CloudCheck,
  Eye,
  History,
  Layers,
  Loader2,
  MessageCircle,
  MonitorPlay,
  PanelRight,
  Pencil,
  Radio,
  Share2,
  StickyNote,
  Timer,
  TriangleAlert,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { boardLink, parseBoardLink } from "../../../lib/board-links.ts";
import { enqueueSave, flushQueuedSaves } from "../../../lib/offline-queue.ts";
import { useTheme } from "../../../lib/theme.ts";
import { BookmarkButton } from "../../bookmark-button.tsx";
import { CommandSearch } from "../../command-search.tsx";
import { ShareButton } from "../../share/share-dialog.tsx";
import { renameBoard } from "../../spaces/actions.ts";
import { button, initials } from "../../ui.tsx";
import { BacklinksPanel } from "./backlinks-panel.tsx";
import { goToElement } from "./board-links.ts";
import { CommentsPanel } from "./comments/comments-panel.tsx";
import { ConnectionPoints } from "./connection-points.tsx";
import { BoardActionsMenu } from "./embed-popover.tsx";
import { HistoryPanel } from "./history/history-panel.tsx";
import { LayersPanel } from "./layers-panel.tsx";
import { useLive } from "./live.ts";
import { MarkdownBlocks } from "./markdown/markdown-blocks.tsx";
import { Minimap } from "./minimap.tsx";
import { NotesPanel } from "./notes/notes-panel.tsx";
import { PresentationPanel } from "./presentation/presentation-panel.tsx";
import { smoothZoom } from "./smooth-zoom.ts";
import { SplitDocPane } from "./split-doc-pane.tsx";
import { StickyNotes } from "./sticky-notes.tsx";
import { WorkshopPanel } from "./workshop-panel.tsx";

// fonts are served by us, never from a CDN (ADR 0022); Arabic glyphs come from our font (ADR 0025)
if (typeof window !== "undefined") {
  (window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = "/excalidraw/";
  registerArabicFonts();
  // PlantUML fences render on our Kroki through this board's API (ADR 0028)
  setDiagramEndpoint(() => {
    const id = location.pathname.match(/^\/s\/([^/?#]+)/)?.[1];
    return id ? `/api/scenes/${id}/diagrams` : undefined;
  });
}

const Excalidraw = dynamic(async () => (await import("@excalidraw/excalidraw")).Excalidraw, {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-stone-500">
      Loading editor…
    </div>
  ),
});

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");
type Status = "saved" | "unsaved" | "saving" | "error" | "conflict" | "readonly";

type Props = {
  sceneId: string;
  spaceId: string;
  title: string;
  version: number;
  elements: unknown[];
  appState: Record<string, unknown>;
  fileIds: string[];
  canShare: boolean;
  role: Role;
  backHref: string;
  /** where the board lives (space, folders), or "Shared with me" */
  crumbs: { label: string; href: string }[];
  userName: string;
  /** ?el= on the URL: the object to bring into view once the board is loaded (P2.6) */
  focusElementId?: string | null;
  /** ?doc= on the URL: open Split View (Doc | Canvas) immediately (Phase 4A) */
  initialDocId?: string | null;
};

const SAVE_DEBOUNCE_MS = 1200;
const SAVE_MAX_WAIT_MS = 8000;
const MIN_SAVE_GAP_MS = 1000;
const AI_BURST_IDLE_MS = 2500;
const THUMBNAIL_EVERY_MS = 15_000;
const UPLOAD_CONCURRENCY = 3;

const scheduleIdle = (cb: () => void) => {
  const ric = (
    window as unknown as {
      requestIdleCallback?: (fn: () => void, o?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  if (ric) return ric(cb, { timeout: 2000 });
  return window.setTimeout(cb, 50);
};

const blobToDataURL = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

export function BoardEditor(props: Props) {
  const { sceneId } = props;
  // the role can change while the board is open (someone changed the sharing): ADR 0031
  const [role, setRole] = useState<Role>(props.role);
  const canEdit = role === "editor" || role === "owner";
  const canComment = canEdit || role === "commenter";
  const [removed, setRemoved] = useState<null | "access" | "signed-out">(null);
  const [splitOpen, setSplitOpen] = useState(Boolean(props.initialDocId));
  const [splitDocId, setSplitDocId] = useState<string | null>(props.initialDocId ?? null);
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const modRef = useRef<ExcalidrawModule | null>(null);
  const versionRef = useRef(props.version);
  const savedSigRef = useRef<string | null>(null);
  /** the persisted appState (background, grid) as last saved or loaded */
  const savedAppSigRef = useRef(appStateSig(props.appState as Record<string, unknown>));
  /** z-order (live element ids) as last saved: a layer change is sent as the full list */
  const savedOrderRef = useRef<string[]>(
    (props.elements as { id?: string; isDeleted?: boolean }[])
      .filter((e) => typeof e.id === "string" && !e.isDeleted)
      .map((e) => e.id as string),
  );
  const savedVersionsRef = useRef<Map<string, number>>(
    new Map(
      (props.elements as { id?: string; version?: number }[])
        .filter((e) => typeof e.id === "string")
        .map((e) => [e.id as string, typeof e.version === "number" ? e.version : 0]),
    ),
  );
  const uploadedRef = useRef(new Set(props.fileIds));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressedRef = useRef(false); // a pointer is down on the board (drawing, dragging)
  const saveAfterUpRef = useRef(false);
  const firstDirtyAtRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const lastSaveAtRef = useRef(0);
  const lastRemoteAtRef = useRef(0);
  const lastThumbRef = useRef(0);
  const thumbStaleRef = useRef(false);
  const stoppedRef = useRef(false);
  const [aiPausedLocal, setAiPausedLocal] = useState(false);
  const [status, setStatus] = useState<Status>(canEdit ? "saved" : "readonly");
  const [title, setTitle] = useState(props.title);
  const [editorApi, setEditorApi] = useState<ExcalidrawImperativeAPI | null>(null);
  // the Library panel lives on the server (ADR 0041): it follows the person and the AI can use it
  const library = useLibrarySync(editorApi);
  const [mod, setMod] = useState<ExcalidrawModule | null>(null);
  /** the one sidebar (plan 0001): which tab is open, null when closed */
  const [sidebarTab, setSidebarTab] = useState<string | null>(null);
  const lastTab = useRef("library");
  const [notesHost, setNotesHost] = useState<HTMLDivElement | null>(null);
  const [commentsHost, setCommentsHost] = useState<HTMLDivElement | null>(null);
  const [commentCount, setCommentCount] = useState(0);
  const [slidesHost, setSlidesHost] = useState<HTMLDivElement | null>(null);
  const [historyHost, setHistoryHost] = useState<HTMLDivElement | null>(null);
  const [layersHost, setLayersHost] = useState<HTMLDivElement | null>(null);
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [presenting, setPresenting] = useState(false);
  // docked by default: an undocked sidebar closes on any click on the board, which would get in
  // the way of linking a note to an element. The pin button changes it, remembered per browser.
  const [docked, setDocked] = useState(
    () => typeof window === "undefined" || localStorage.getItem("sab:sidebar-docked") !== "0",
  );
  const onDock = useCallback((d: boolean) => {
    setDocked(d);
    localStorage.setItem("sab:sidebar-docked", d ? "1" : "0");
  }, []);
  const notesOpen = sidebarTab === "notes";
  const openSidebar = useCallback(
    (tab: string | null) => {
      if (!editorApi) return;
      editorApi.toggleSidebar({ name: "default", tab: tab ?? undefined, force: tab !== null });
    },
    [editorApi],
  );
  const setNotesOpen = useCallback(
    (open: boolean) => openSidebar(open ? "notes" : null),
    [openSidebar],
  );
  const setCommentsOpen = useCallback(
    (open: boolean) => openSidebar(open ? "comments" : null),
    [openSidebar],
  );
  const [noteCount, setNoteCount] = useState(0);

  // read once on mount; later prop changes must not reset the canvas
  const [initialData] = useState(() => ({
    elements: props.elements as never,
    appState: { ...props.appState },
    scrollToContent: true,
  }));

  useEffect(() => {
    import("@excalidraw/excalidraw").then((m) => {
      modRef.current = m;
      setMod(m);
    });
  }, []);

  /** board signature: element versions + persisted appState */
  const signature = useCallback(
    (elements: readonly unknown[], appState: Record<string, unknown>) => {
      const m = modRef.current;
      if (!m) return null;
      return `${m.hashElementsVersion(elements as never)}|${appStateSig(appState)}`;
    },
    [],
  );

  const uploadThumbnail = useCallback(async () => {
    const api = apiRef.current;
    const m = modRef.current;
    if (!api || !m) return;
    const elements = api.getSceneElements();
    if (elements.length === 0) return;
    lastThumbRef.current = Date.now();
    thumbStaleRef.current = false;
    const blob = await m.exportToBlob({
      elements,
      appState: { ...api.getAppState(), exportBackground: true },
      files: api.getFiles(),
      mimeType: "image/png",
      maxWidthOrHeight: 480,
    });
    await fetch(`/api/scenes/${sceneId}/thumbnail`, {
      method: "PUT",
      body: blob,
      headers: { "content-type": "image/png" },
    });
  }, [sceneId]);

  /** Marks every element using `fileId` as deleted and shows the reason. */
  const rejectImage = useCallback((fileId: string, reason: string) => {
    const api = apiRef.current;
    const m = modRef.current;
    if (!api || !m) return;
    api.updateScene({
      elements: api
        .getSceneElementsIncludingDeleted()
        .map((e) =>
          e.type === "image" && e.fileId === fileId ? m.newElementWith(e, { isDeleted: true }) : e,
        ),
      captureUpdate: m.CaptureUpdateAction.IMMEDIATELY,
    });
    api.setToast({ message: `Image not added: ${reason}`, closable: true, duration: 8000 });
  }, []);

  const save = useCallback(async () => {
    const api = apiRef.current;
    if (!api || stoppedRef.current) return;
    // mid-drag, saving (and the thumbnail after it, which re-decodes every image) would stutter
    // the drag: wait for the pointer to come up
    if (pressedRef.current) {
      saveAfterUpRef.current = true;
      return;
    }
    if (savingRef.current) {
      pendingRef.current = true;
      return;
    }
    savingRef.current = true;
    firstDirtyAtRef.current = null;
    setStatus("saving");
    try {
      // upload new images with bounded concurrency (max 3), so the saved board never points at a missing file
      const files = api.getFiles();
      const missingIds: string[] = [];
      const seenUpload = new Set<string>();
      for (const el of api.getSceneElements()) {
        if (el.type !== "image" || !el.fileId || uploadedRef.current.has(el.fileId)) continue;
        if (seenUpload.has(el.fileId) || !files[el.fileId]) continue;
        seenUpload.add(el.fileId);
        missingIds.push(el.fileId);
      }
      if (missingIds.length) {
        let cursor = 0;
        const worker = async () => {
          while (cursor < missingIds.length) {
            const fileId = missingIds[cursor++] as string;
            const file = files[fileId];
            if (!file) continue;
            const blob = await (await fetch(file.dataURL)).blob();
            const res = await fetch(`/api/scenes/${sceneId}/files/${encodeURIComponent(fileId)}`, {
              method: "PUT",
              body: blob,
              headers: { "content-type": file.mimeType },
            });
            if (res.status === 413 || res.status === 415) {
              const reason =
                ((await res.json().catch(() => ({}))) as { error?: string }).error ??
                "file rejected";
              rejectImage(fileId, res.status === 413 ? "Image is too large (max 10 MB)" : reason);
              continue;
            }
            if (!res.ok) throw new Error(`file upload failed (${res.status})`);
            uploadedRef.current.add(fileId);
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(UPLOAD_CONCURRENCY, missingIds.length) }, () => worker()),
        );
      }

      // re-read (rejected images are gone now); send delta elements when we already have a baseline
      const allElements = api.getSceneElementsIncludingDeleted();
      const appState = api.getAppState() as unknown as Record<string, unknown>;
      const sig = signature(allElements, appState);
      const changed = allElements.filter(
        (e) => e.version > (savedVersionsRef.current.get(e.id) ?? -1),
      );
      const order = allElements.filter((e) => !e.isDeleted).map((e) => e.id);
      const sendDelta =
        savedVersionsRef.current.size > 0 &&
        changed.length > 0 &&
        changed.length < allElements.length &&
        !orderChanged(savedOrderRef.current, order);
      const payloadElements = sendDelta ? changed : allElements;
      const res = await fetch(`/api/scenes/${sceneId}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          baseVersion: versionRef.current,
          elements: payloadElements,
          appState,
          delta: sendDelta,
        }),
      });
      if (res.status === 409) {
        stoppedRef.current = true;
        setStatus("conflict");
        return;
      }
      if (!res.ok) throw new Error(`save failed (${res.status})`);
      versionRef.current = (await res.json()).version;
      for (const e of payloadElements) {
        savedVersionsRef.current.set(
          e.id,
          Math.max(savedVersionsRef.current.get(e.id) ?? -1, e.version),
        );
      }
      savedSigRef.current = sig;
      savedAppSigRef.current = appStateSig(appState);
      savedOrderRef.current = order;
      lastSaveAtRef.current = Date.now();
      setStatus("saved");
      const quiet = Date.now() - lastRemoteAtRef.current > AI_BURST_IDLE_MS;
      if (quiet && Date.now() - lastThumbRef.current > THUMBNAIL_EVERY_MS)
        scheduleIdle(() => void uploadThumbnail().catch(() => {}));
      else thumbStaleRef.current = true;
    } catch (err) {
      console.warn("[editor]", err);
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        const curApi = apiRef.current;
        if (curApi) {
          void enqueueSave(sceneId, {
            baseVersion: versionRef.current,
            elements: curApi.getSceneElementsIncludingDeleted(),
            appState: curApi.getAppState() as unknown as Record<string, unknown>,
            delta: false,
          }).catch(() => undefined);
        }
      }
      setStatus("error");
      timerRef.current = setTimeout(() => void save(), 5000); // retry
    } finally {
      savingRef.current = false;
      if (pendingRef.current) {
        pendingRef.current = false;
        const wait = Math.max(0, MIN_SAVE_GAP_MS - (Date.now() - lastSaveAtRef.current));
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => void save(), wait);
      }
    }
  }, [sceneId, signature, uploadThumbnail, rejectImage]);

  // one theme for the page and the canvas: Excalidraw's own toggle changes the app's
  const { dark, setPref: setThemePref } = useTheme();
  const themeRef = useRef<"light" | "dark">("light");
  themeRef.current = dark ? "dark" : "light";

  // Flush any IndexedDB offline-queued saves when connectivity returns (Phase 4B).
  useEffect(() => {
    const onOnline = () => {
      void flushQueuedSaves(sceneId, async (item) => {
        const res = await fetch(`/api/scenes/${sceneId}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(item.payload),
        });
        if (res.ok) {
          const out = (await res.json()) as { version?: number };
          if (typeof out.version === "number") versionRef.current = out.version;
          setStatus("saved");
          return true;
        }
        return false;
      });
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [sceneId]);

  const onChange = useCallback(
    (elements: readonly unknown[], appState: unknown) => {
      const picked = (appState as { theme?: string }).theme;
      if ((picked === "light" || picked === "dark") && picked !== themeRef.current) {
        themeRef.current = picked;
        setThemePref(picked);
      }
      if (!canEdit || stoppedRef.current) return;
      const sig = signature(elements, appState as Record<string, unknown>);
      if (sig === null) return;
      if (savedSigRef.current === null) {
        savedSigRef.current = sig; // baseline = what we loaded
        return;
      }
      if (sig === savedSigRef.current) return;
      setStatus((s) => (s === "saving" ? s : "unsaved"));
      const now = Date.now();
      firstDirtyAtRef.current ??= now;
      if (timerRef.current) clearTimeout(timerRef.current);
      const waited = now - firstDirtyAtRef.current;
      timerRef.current = setTimeout(
        () => void save(),
        waited > SAVE_MAX_WAIT_MS ? 0 : SAVE_DEBOUNCE_MS,
      );
    },
    [canEdit, save, signature, setThemePref],
  );

  // load the board's images once the editor is ready
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per mount
  const onApi = useCallback(async (api: ExcalidrawImperativeAPI) => {
    apiRef.current = api;
    setEditorApi(api);
    const loaded = await Promise.all(
      props.fileIds.map(async (id) => {
        const res = await fetch(`/api/scenes/${sceneId}/files/${encodeURIComponent(id)}`);
        if (!res.ok) return null;
        const blob = await res.blob();
        return {
          id,
          mimeType: blob.type,
          dataURL: await blobToDataURL(blob),
          created: Date.now(),
        };
      }),
    );
    const files = loaded.filter((f): f is NonNullable<typeof f> => f !== null);
    if (files.length) api.addFiles(files as never);
    if (props.focusElementId) {
      // let the first render settle, then jump (initialData scrolled to the whole content)
      setTimeout(() => goToElement(api, props.focusElementId as string), 150);
    } else {
      // a board bigger than the screen opens zoomed out to show all of it (never zoomed in)
      setTimeout(() => {
        const els = api.getSceneElements();
        const m = modRef.current;
        if (!els.length || !m) return;
        const [x1, y1, x2, y2] = m.getCommonBounds(els);
        const { width, height } = api.getAppState();
        if (x2 - x1 > width * 0.9 || y2 - y1 > height * 0.85)
          api.scrollToContent(els, { fitToViewport: true, viewportZoomFactor: 0.9 });
      }, 100);
    }
  }, []);

  const router = useRouter();
  /** links to objects (Excalidraw's "Copy link to object") use our canonical /s/<id>?el= form */
  const linkForSelection = useCallback(
    (id: string) => boardLink(location.origin, sceneId, id),
    [sceneId],
  );
  /** a board link opens in place: same board jumps, another board navigates */
  const onLinkOpen = useCallback(
    (element: unknown, event: CustomEvent<{ nativeEvent: MouseEvent }>) => {
      const link = (element as { link?: string | null }).link;
      const target = parseBoardLink(link, location.origin);
      const api = apiRef.current;
      if (!target || !api) return;
      const native = event.detail?.nativeEvent;
      if (native?.ctrlKey || native?.metaKey || native?.shiftKey) return; // new tab: browser default
      event.preventDefault();
      if (target.sceneId === sceneId) {
        if (target.elementId) goToElement(api, target.elementId);
      } else {
        router.push(boardLink("", target.sceneId, target.elementId ?? undefined));
      }
    },
    [sceneId, router],
  );

  const onRemoteSync = useCallback(
    (elements: { id: string; version: number; fileId?: string | null }[], from: string) => {
      lastRemoteAtRef.current = Date.now();
      // Server/MCP writes are already persisted in Postgres: update our baseline so we never
      // echo-save the entire board back when Excalidraw fires onChange for those elements.
      if (from === "server") {
        for (const e of elements) {
          savedVersionsRef.current.set(
            e.id,
            Math.max(savedVersionsRef.current.get(e.id) ?? -1, e.version),
          );
          if (e.fileId) uploadedRef.current.add(e.fileId);
        }
        const api = apiRef.current;
        if (api) {
          const all = api.getSceneElementsIncludingDeleted();
          // unsaved local work: newer elements, or a background/grid change not saved yet
          const hasLocalUnsaved =
            all.some((e) => e.version > (savedVersionsRef.current.get(e.id) ?? -1)) ||
            appStateSig(api.getAppState() as unknown as Record<string, unknown>) !==
              savedAppSigRef.current;
          if (!hasLocalUnsaved) {
            if (timerRef.current) {
              clearTimeout(timerRef.current);
              timerRef.current = null;
            }
            savedSigRef.current = null;
            setStatus((s) => (s === "saving" ? s : "saved"));
          }
        }
      }
    },
    [],
  );

  const live = useLive({
    api: editorApi,
    mod,
    sceneId,
    role,
    onRole: setRole,
    onRemoved: (why) => {
      stoppedRef.current = true;
      setRemoved(why);
    },
    onRemoteSync,
  });
  const aiPaused = live.aiStatus.paused ?? aiPausedLocal;
  // after a reload no ai-status event says the board is paused: ask once, so the pill shows
  // and an editor can resume AI edits
  useEffect(() => {
    if (!canEdit) return;
    let gone = false;
    fetch(`/api/scenes/${sceneId}/ai-control`)
      .then((r) => (r.ok ? (r.json() as Promise<{ paused?: boolean }>) : null))
      .then((s) => {
        if (!gone && s?.paused) setAiPausedLocal(true);
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [canEdit, sceneId]);
  const toggleAiPause = useCallback(async () => {
    const next = !aiPaused;
    setAiPausedLocal(next);
    await fetch(`/api/scenes/${sceneId}/ai-control`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paused: next }),
    }).catch(() => setAiPausedLocal(!next));
  }, [aiPaused, sceneId]);
  // a role change while open: the status line follows (view-only boards do not save)
  useEffect(() => {
    setStatus((s) => (canEdit ? (s === "readonly" ? "saved" : s) : "readonly"));
  }, [canEdit]);
  const others = [...new Map(live.peers.map((p) => [p.userId, p])).values()];

  // zoom buttons/shortcuts scale the cached drawing and re-draw once when the zoom settles
  useEffect(() => (editorApi ? smoothZoom(editorApi) : undefined), [editorApi]);

  // Alt+L opens the library, Alt+C the comments and Alt+N the notes (again closes); Ctrl+F stays Excalidraw's search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const tab =
        e.code === "KeyL"
          ? "library"
          : e.code === "KeyN"
            ? "notes"
            : e.code === "KeyC"
              ? "comments"
              : null;
      if (!tab) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, [contenteditable='true']")) return;
      e.preventDefault();
      openSidebar(sidebarTab === tab ? null : tab);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openSidebar, sidebarTab]);

  // track drags on the board: save() waits for the pointer to come up
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.(".excalidraw__canvas"))
        pressedRef.current = true;
    };
    const up = () => {
      pressedRef.current = false;
      if (saveAfterUpRef.current) {
        saveAfterUpRef.current = false;
        void save();
      }
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, [save]);

  // warn before leaving with unsaved changes; flush on tab hide
  useEffect(() => {
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (status === "unsaved" || status === "saving" || status === "error") e.preventDefault();
    };
    const onHide = () => {
      if (document.visibilityState !== "hidden") return;
      if (status === "unsaved") void save();
      else if (thumbStaleRef.current) uploadThumbnail().catch(() => {});
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [status, save, uploadThumbnail]);

  // leaving via "← Boards": refresh a stale thumbnail so the dashboard shows the latest state
  useEffect(
    () => () => {
      if (thumbStaleRef.current) uploadThumbnail().catch(() => {});
    },
    [uploadThumbnail],
  );

  const statusLabel: Record<Status, string> = {
    saved: "Saved",
    unsaved: "Unsaved changes",
    saving: "Saving…",
    error: "Save failed, retrying…",
    conflict: "Changed elsewhere. Reload to continue",
    readonly: "View only",
  };
  const statusColor: Record<Status, string> = {
    saved: "text-emerald-700",
    unsaved: "text-stone-500",
    saving: "text-stone-500",
    error: "text-red-700",
    conflict: "text-red-700",
    readonly: "text-stone-500",
  };

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-stone-200 bg-surface ps-3 pe-4 text-[15px]">
        <Link
          href={props.backHref}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 hover:text-stone-900"
          aria-label="Back to boards"
          title="Back"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden />
        </Link>

        {/* where the board lives › its title */}
        <nav className="flex min-w-0 flex-1 items-center gap-1" aria-label="Breadcrumb">
          {props.crumbs.map((c) => (
            <span key={c.href} className="hidden min-w-0 shrink items-center gap-1 md:flex">
              <Link
                href={c.href}
                className="truncate rounded-md px-2 py-1 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
              >
                {c.label}
              </Link>
              <ChevronRight className="h-4 w-4 shrink-0 text-stone-300" aria-hidden />
            </span>
          ))}
          {canEdit ? (
            <form action={renameBoard} className="group relative flex min-w-0 items-center">
              <input type="hidden" name="sceneId" value={sceneId} />
              <input
                name="title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={(e) => e.currentTarget.form?.requestSubmit()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    setTitle(props.title);
                    e.currentTarget.blur();
                  }
                }}
                maxLength={200}
                required
                dir="auto"
                aria-label="Board title"
                title="Rename board"
                className="max-w-[28rem] min-w-24 truncate rounded-md border border-transparent px-2 py-1 font-semibold text-stone-900 outline-none [field-sizing:content] hover:border-stone-200 focus:border-brand focus:ring-3 focus:ring-brand/15"
              />
              <Pencil
                className="pointer-events-none ms-1 h-4 w-4 shrink-0 text-stone-400 opacity-0 transition-opacity group-hover:opacity-100"
                aria-hidden
              />
            </form>
          ) : (
            <span dir="auto" className="truncate px-2 font-semibold text-stone-900">
              {title}
            </span>
          )}
          {!canEdit && (
            <span
              className="ms-1 inline-flex shrink-0 items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-600"
              data-testid="role-badge"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden />
              {role === "commenter" ? "Can comment" : "View only"}
            </span>
          )}
        </nav>

        {/* save state */}
        {status !== "readonly" && (
          <span
            className={`flex shrink-0 items-center gap-1.5 text-sm ${statusColor[status]}`}
            title={status === "saved" ? "All changes saved" : undefined}
          >
            {status === "saved" && <CloudCheck className="h-[18px] w-[18px]" aria-hidden />}
            {status === "saving" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {status === "unsaved" && (
              <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />
            )}
            {(status === "error" || status === "conflict") && (
              <TriangleAlert className="h-4 w-4" aria-hidden />
            )}
            <span role="status" data-testid="save-status" className="hidden sm:inline">
              {statusLabel[status]}
            </span>
          </span>
        )}
        {status === "readonly" && (
          <span role="status" data-testid="save-status" className="sr-only">
            {statusLabel[status]}
          </span>
        )}
        {status === "conflict" && (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={button("secondary", "sm")}
          >
            Reload
          </button>
        )}

        {/* AI assistant live indicator + pause/resume */}
        {canEdit && (live.aiStatus.active || aiPaused) && (
          <button
            type="button"
            data-testid="ai-status-pill"
            onClick={() => void toggleAiPause()}
            title={aiPaused ? "Resume AI edits on this board" : "Pause AI edits on this board"}
            className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
              aiPaused
                ? "border-amber-300 bg-amber-50 text-amber-800"
                : "border-brand/30 bg-brand-soft text-brand-strong"
            }`}
          >
            {!aiPaused && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
            <span>
              {aiPaused
                ? "AI paused"
                : `AI: ${live.aiStatus.tool ?? "drawing"}…${live.aiStatus.queueDepth ? ` (+${live.aiStatus.queueDepth})` : ""}`}
            </span>
          </button>
        )}

        {/* who else is here (click avatar to follow their viewport) */}
        {others.length > 0 && (
          <div className="flex shrink-0 items-center gap-1.5" data-testid="presence">
            {canEdit && (
              <button
                type="button"
                data-testid="spotlight-toggle"
                aria-pressed={live.spotlight}
                onClick={() => live.setSpotlight(!live.spotlight)}
                title={
                  live.spotlight
                    ? "Stop asking everyone to follow you"
                    : "Spotlight: bring everyone to your view"
                }
                className={button(
                  live.spotlight ? "primary" : "ghost",
                  "sm",
                  "h-8 gap-1.5 px-2.5 text-xs",
                )}
              >
                <Radio className={`h-4 w-4 ${live.spotlight ? "animate-pulse" : ""}`} aria-hidden />
                <span className="hidden md:inline">
                  {live.spotlight ? "Spotlighting" : "Follow me"}
                </span>
              </button>
            )}
            <div className="flex shrink-0 -space-x-2" title="Click someone to follow their view">
              {others.slice(0, 5).map((p) => {
                const isFollowed = live.following?.userId === p.userId;
                return (
                  <button
                    key={p.userId}
                    type="button"
                    onClick={() =>
                      live.followUser(isFollowed ? null : { userId: p.userId, name: p.name })
                    }
                    title={
                      isFollowed
                        ? `Stop following ${p.name}`
                        : p.lock
                          ? `Follow ${p.name} (editing a block)`
                          : `Follow ${p.name}`
                    }
                    aria-pressed={isFollowed}
                    className={`relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-xs font-semibold text-white ring-2 transition-transform hover:z-10 hover:scale-105 ${
                      isFollowed ? "z-10 ring-brand" : "ring-surface"
                    }`}
                    style={{ background: p.color }}
                  >
                    {initials(p.name)}
                    {p.lock && (
                      <span
                        className="absolute -end-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-surface"
                        aria-hidden
                      />
                    )}
                  </button>
                );
              })}
              {others.length > 5 && (
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-stone-200 text-xs font-semibold text-stone-700 ring-2 ring-surface">
                  +{others.length - 5}
                </span>
              )}
            </div>
          </div>
        )}

        <span className="h-6 w-px shrink-0 bg-stone-200" aria-hidden />

        <CommandSearch
          compact
          currentSceneId={sceneId}
          onJumpSameBoard={(elId, url) => {
            if (elId && editorApi) {
              goToElement(editorApi, elId);
              if (url.includes("thread=")) openSidebar("comments");
              return;
            }
            if (url.includes("thread=")) openSidebar("comments");
            else if (url !== `/s/${sceneId}`) router.push(url);
          }}
        />
        <BookmarkButton
          kind="board"
          targetId={sceneId}
          label={title}
          spaceId={props.spaceId}
          className="h-9 w-9 px-0 py-0 [&_svg]:h-[18px] [&_svg]:w-[18px]"
        />
        <button
          type="button"
          data-testid="workshop-toggle"
          aria-pressed={workshopOpen}
          aria-label="Workshop timer and voting"
          title="Workshop timer, voting, and reactions"
          onClick={() => setWorkshopOpen((v) => !v)}
          className={`inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${workshopOpen ? "bg-brand-soft text-brand-strong" : "text-stone-700 hover:bg-stone-100"}`}
        >
          <Timer className="h-[18px] w-[18px]" aria-hidden />
        </button>
        <BoardActionsMenu sceneId={sceneId} canEdit={canEdit} canShare={props.canShare} />
        <button
          type="button"
          data-testid="split-doc-toggle"
          aria-pressed={splitOpen}
          aria-label={splitOpen ? "Close side-by-side doc" : "Open doc beside canvas"}
          title="Open a document beside this board (Split View)"
          onClick={() => setSplitOpen((v) => !v)}
          className={`inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${splitOpen ? "bg-brand-soft text-brand-strong" : "text-stone-700 hover:bg-stone-100"}`}
        >
          <BookOpenText className="h-[18px] w-[18px]" aria-hidden />
        </button>
        <button
          type="button"
          data-testid="sidebar-toggle"
          // Excalidraw keeps its sidebar open when a click lands on a .sidebar-trigger
          aria-pressed={sidebarTab !== null}
          aria-label={sidebarTab ? "Close sidebar" : "Open sidebar"}
          title="Library, comments, notes and search (Alt+L, Alt+C, Alt+N, Ctrl+F)"
          onClick={() => openSidebar(sidebarTab ? null : lastTab.current)}
          className={`sidebar-trigger relative inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${sidebarTab ? "bg-brand-soft text-brand-strong" : "text-stone-700 hover:bg-stone-100"}`}
        >
          <PanelRight className="h-[18px] w-[18px]" aria-hidden />
          {noteCount + commentCount ? (
            <span
              className="absolute -top-1 -end-1 min-w-[18px] rounded-full bg-brand px-1 text-center text-[11px] leading-[18px] text-white"
              title={`${commentCount} open comments, ${noteCount} notes`}
            >
              {noteCount + commentCount}
            </span>
          ) : null}
        </button>
        {props.canShare && (
          <ShareButton
            target={{ kind: "scene", id: sceneId }}
            icon={<Share2 className="h-4 w-4" aria-hidden />}
            className={button("primary", "md")}
          />
        )}
      </header>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div ref={setStage} className="relative min-h-0 flex-1 bg-surface">
          <Excalidraw
            excalidrawAPI={(api) => void onApi(api)}
            initialData={initialData}
            onChange={onChange}
            theme={dark ? "dark" : "light"}
            viewModeEnabled={!canEdit || presenting}
            isCollaborating={others.length > 0}
            onPointerUpdate={live.onPointerUpdate}
            generateLinkForSelection={linkForSelection}
            onLinkOpen={onLinkOpen as never}
            // shortcuts work even when focus sits on our own UI (minimap, notes, format bar)
            handleKeyboardGlobally
            autoFocus
            name={title}
            UIOptions={{ canvasActions: { toggleTheme: true } }}
            onLibraryChange={library.onLibraryChange}
            // "Browse libraries" comes back here with #addLibrary=<url>
            libraryReturnUrl={
              typeof window === "undefined" ? undefined : window.location.href.split("#")[0]
            }
          >
            {/* one sidebar with Search, Library and Notes (plan 0001); our header button opens it */}
            {mod && (
              <mod.DefaultSidebar
                docked={docked}
                onDock={onDock}
                onStateChange={(st) => {
                  const tab = st?.name === "default" ? (st.tab ?? "library") : null;
                  if (tab) lastTab.current = tab;
                  setSidebarTab(tab);
                }}
              >
                <mod.DefaultSidebar.TabTriggers>
                  <mod.Sidebar.TabTrigger
                    tab="comments"
                    title="Comments (Alt+C)"
                    data-testid="sidebar-tab-comments"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden />
                  </mod.Sidebar.TabTrigger>
                  <mod.Sidebar.TabTrigger
                    tab="notes"
                    title="Notes (Alt+N)"
                    data-testid="sidebar-tab-notes"
                  >
                    <StickyNote className="h-4 w-4" aria-hidden />
                  </mod.Sidebar.TabTrigger>
                  <mod.Sidebar.TabTrigger
                    tab="presentation"
                    title="Presentation"
                    data-testid="sidebar-tab-presentation"
                  >
                    <MonitorPlay className="h-4 w-4" aria-hidden />
                  </mod.Sidebar.TabTrigger>
                  <mod.Sidebar.TabTrigger
                    tab="history"
                    title="Version history"
                    data-testid="sidebar-tab-history"
                  >
                    <History className="h-4 w-4" aria-hidden />
                  </mod.Sidebar.TabTrigger>
                  <mod.Sidebar.TabTrigger
                    tab="layers"
                    title="Layers"
                    data-testid="sidebar-tab-layers"
                  >
                    <Layers className="h-4 w-4" aria-hidden />
                  </mod.Sidebar.TabTrigger>
                </mod.DefaultSidebar.TabTriggers>
                <mod.Sidebar.Tab tab="notes" className="sab-notes-tab">
                  <div ref={setNotesHost} className="h-full min-h-0" />
                </mod.Sidebar.Tab>
                <mod.Sidebar.Tab tab="comments" className="sab-notes-tab">
                  <div ref={setCommentsHost} className="h-full min-h-0" />
                </mod.Sidebar.Tab>
                <mod.Sidebar.Tab tab="presentation" className="sab-notes-tab">
                  <div ref={setSlidesHost} className="h-full min-h-0" />
                </mod.Sidebar.Tab>
                <mod.Sidebar.Tab tab="history" className="sab-notes-tab">
                  <div ref={setHistoryHost} className="h-full min-h-0" />
                </mod.Sidebar.Tab>
                <mod.Sidebar.Tab tab="layers" className="sab-notes-tab">
                  <div ref={setLayersHost} className="h-full min-h-0" />
                </mod.Sidebar.Tab>
              </mod.DefaultSidebar>
            )}
          </Excalidraw>
          {editorApi && mod && (
            <LibrarySearch
              api={editorApi}
              mod={mod}
              items={library.items}
              sources={library.sources}
              open={sidebarTab === "library"}
              canEdit={canEdit}
            />
          )}
          {editorApi && (
            <BacklinksPanel api={editorApi} sceneId={sceneId} open={sidebarTab === "search"} />
          )}
          {editorApi && mod && canEdit && <ConnectionPoints api={editorApi} mod={mod} />}
          {editorApi && mod && canEdit && (
            <MarkdownBlocks api={editorApi} mod={mod} sceneId={sceneId} />
          )}
          {editorApi && mod && canEdit && <StickyNotes api={editorApi} mod={mod} />}
          {editorApi && mod && <Minimap api={editorApi} mod={mod} />}
          {editorApi && (
            <NotesPanel
              api={editorApi}
              mod={mod}
              sceneId={sceneId}
              canEdit={canEdit}
              canComment={canComment}
              open={notesOpen}
              onOpenChange={setNotesOpen}
              host={notesHost}
              onCount={setNoteCount}
            />
          )}
          {editorApi && (
            <CommentsPanel
              api={editorApi}
              sceneId={sceneId}
              canComment={canComment}
              canEdit={canEdit}
              open={sidebarTab === "comments"}
              onOpenChange={setCommentsOpen}
              host={commentsHost}
              onCount={setCommentCount}
            />
          )}
          {editorApi && mod && (
            <PresentationPanel
              api={editorApi}
              mod={mod}
              canEdit={canEdit}
              open={sidebarTab === "presentation"}
              host={slidesHost}
              stage={stage}
              onPresentingChange={setPresenting}
            />
          )}
          {editorApi && (
            <HistoryPanel
              sceneId={sceneId}
              canEdit={canEdit}
              open={sidebarTab === "history"}
              host={historyHost}
            />
          )}
          {editorApi && (
            <LayersPanel
              api={editorApi}
              canEdit={canEdit}
              open={sidebarTab === "layers"}
              host={layersHost}
            />
          )}
          {workshopOpen && (
            <WorkshopPanel
              api={editorApi}
              sceneId={sceneId}
              canEdit={canEdit}
              canComment={canComment}
              onClose={() => setWorkshopOpen(false)}
            />
          )}
          {live.following && (
            <div
              role="status"
              data-testid="follow-banner"
              className="pointer-events-auto absolute bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-brand/30 bg-surface/95 px-3.5 py-1.5 text-xs font-medium text-stone-800 shadow-lg backdrop-blur"
            >
              <Radio className="h-3.5 w-3.5 animate-pulse text-brand" aria-hidden />
              <span>Following {live.following.name}</span>
              <button
                type="button"
                onClick={() => live.followUser(null)}
                className="cursor-pointer rounded-full bg-stone-100 px-2 py-0.5 text-[11px] hover:bg-stone-200"
              >
                Stop
              </button>
            </div>
          )}
          {!live.following && live.stoppedFollowing && (
            <div
              role="status"
              data-testid="follow-stopped-banner"
              className="pointer-events-auto absolute bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-stone-200 bg-surface/95 px-3.5 py-1.5 text-xs text-stone-700 shadow-lg backdrop-blur"
            >
              <span>Stopped following {live.stoppedFollowing.name}</span>
              <button
                type="button"
                onClick={() => live.followUser(live.stoppedFollowing)}
                className="cursor-pointer rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand-strong hover:opacity-90"
              >
                Resume
              </button>
              <button
                type="button"
                onClick={() => live.dismissStoppedFollow()}
                aria-label="Dismiss"
                className="cursor-pointer rounded-full p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </div>
          )}
          {removed && (
            <div
              data-testid="access-removed"
              role="alert"
              className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-surface/90 text-center"
            >
              <p className="text-lg font-semibold">
                {removed === "access" ? "Access removed" : "You were signed out"}
              </p>
              <p className="max-w-sm text-sm text-stone-600">
                {removed === "access"
                  ? "This board is no longer shared with you."
                  : "Sign in again to keep working."}
              </p>
              <Link href="/" className={button("primary")}>
                Go to my boards
              </Link>
            </div>
          )}
        </div>
        {splitOpen && (
          <SplitDocPane
            boardId={sceneId}
            boardTitle={title}
            spaceId={props.spaceId}
            docId={splitDocId}
            onSelectDoc={setSplitDocId}
            onClose={() => setSplitOpen(false)}
          />
        )}
      </div>
    </div>
  );
}

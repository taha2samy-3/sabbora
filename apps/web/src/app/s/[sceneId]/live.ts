"use client";
// The board's realtime connection (P2.1–P2.2, ADR 0031): edits from the others are reconciled
// into the canvas as they happen, cursors and names show, a Markdown block being edited by
// someone is locked for the rest, and permission changes apply without a reload. Saving stays
// with the editor's autosave; the server merges every save (see the scene PUT route).
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { Role } from "@sabbora/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");
type El = {
  id: string;
  version: number;
  versionNonce: number;
  type: string;
  updated?: number;
  fileId?: string | null;
  isDeleted?: boolean;
};

export type Peer = {
  sid: string;
  userId: string;
  name: string;
  color: string;
  lock: string | null;
  pointer?: { x: number; y: number; button: "down" | "up"; tool: "pointer" | "laser" };
};

export type AiStatus = {
  active: boolean;
  tool?: string;
  queueDepth?: number;
  paused?: boolean;
  actorName?: string;
};

// ── Markdown block locks, read by markdown-blocks.tsx ──
const locks = new Map<string, string>(); // elementId → who is editing it
let announce: ((elementId: string | null) => void) | null = null;
let claimFn: ((elementId: string) => Promise<boolean>) | null = null;
let releaseFn: ((elementId: string) => void) | null = null;
/** The name of whoever else is editing this block, or null. */
export const blockLockedBy = (elementId: string) => locks.get(elementId) ?? null;
/** Tell the others which block we are editing (null: none). */
export const announceEditing = (elementId: string | null) => announce?.(elementId);
/** Ask realtime to let this tab exclusively render a pending AI block (defaults true offline). */
export const claimPendingRender = (elementId: string): Promise<boolean> =>
  claimFn ? claimFn(elementId) : Promise.resolve(true);
export const releasePendingRender = (elementId: string) => releaseFn?.(elementId);

/** Edits made since this long before a newcomer joined are sent to them (they loaded the rest). */
const RECENT_MS = 10 * 60_000;
const SEND_EVERY_MS = 60;
const POINTER_EVERY_MS = 40;
const VIEWPORT_EVERY_MS = 80;

export type FollowTarget = { userId: string; name: string };

async function fetchTicket(sceneId: string): Promise<string | null> {
  const res = await fetch(`/api/scenes/${sceneId}/realtime`, { method: "POST" }).catch(() => null);
  if (!res?.ok) return null;
  return ((await res.json()) as { ticket: string }).ticket;
}

const blobToDataURL = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

export function useLive(opts: {
  api: ExcalidrawImperativeAPI | null;
  mod: ExcalidrawModule | null;
  sceneId: string;
  role: Role;
  onRole: (role: Role) => void;
  onRemoved: (why: "access" | "signed-out") => void;
  /** Called when elements arrive from the server/MCP (`from === "server"`) or another editor. */
  onRemoteSync?: (elements: El[], from: string) => void;
}) {
  const { api, mod, sceneId } = opts;
  const [peers, setPeers] = useState<Peer[]>([]);
  const [connected, setConnected] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatus>({ active: false });
  const [following, setFollowing] = useState<FollowTarget | null>(null);
  const [stoppedFollowing, setStoppedFollowing] = useState<FollowTarget | null>(null);
  const [spotlight, setSpotlightState] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const roleRef = useRef(opts.role);
  roleRef.current = opts.role;
  const cb = useRef(opts);
  cb.current = opts;
  const lastPointer = useRef(0);
  const lastViewport = useRef(0);
  const lastVpKey = useRef("");
  const followingRef = useRef<FollowTarget | null>(null);
  followingRef.current = following;
  const spotlightRef = useRef(false);
  spotlightRef.current = spotlight;
  const peerMapRef = useRef<Map<string, Peer>>(new Map());

  useEffect(() => {
    if (!api || !mod) return;
    const sent = new Map<string, number>(); // element id → version the others have
    for (const e of api.getSceneElementsIncludingDeleted()) sent.set(e.id, e.version);
    const peerMap = new Map<string, Peer>();
    peerMapRef.current = peerMap;
    const fetching = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let peersFrame = 0;
    let closed = false;

    const socket = io({
      path: "/socket.io",
      transports: ["websocket"],
      reconnectionAttempts: 20,
      // a fresh ticket for every (re)connect: tickets last a minute
      auth: (done) => void fetchTicket(sceneId).then((ticket) => done({ ticket: ticket ?? "" })),
    });
    socketRef.current = socket;

    const flushPeers = (updateReactList = true) => {
      peersFrame = 0;
      const list = [...peerMap.values()];
      if (updateReactList) setPeers(list);
      locks.clear();
      for (const p of list) if (p.lock) locks.set(p.lock, p.name);
      api.updateScene({
        collaborators: new Map(
          list.map((p) => [
            p.sid,
            {
              id: p.userId,
              socketId: p.sid,
              username: p.name,
              color: { background: p.color, stroke: p.color },
              ...(p.pointer
                ? {
                    pointer: { x: p.pointer.x, y: p.pointer.y, tool: p.pointer.tool },
                    button: p.pointer.button,
                  }
                : {}),
            },
          ]),
        ) as never,
      });
    };
    const showPeers = (updateReactList = true) => {
      if (updateReactList) {
        flushPeers(true);
        return;
      }
      // coalesce frequent pointer updates into one scene update per animation frame
      if (!peersFrame) peersFrame = requestAnimationFrame(() => flushPeers(false));
    };

    /** images others added: their files arrive once the sender's autosave uploaded them */
    const loadFiles = (elements: El[], attempt = 0) => {
      const have = api.getFiles();
      const missing = elements.filter(
        (e) =>
          e.type === "image" &&
          e.fileId &&
          !e.isDeleted &&
          !have[e.fileId] &&
          !fetching.has(e.fileId),
      );
      for (const e of missing) {
        const id = e.fileId as string;
        fetching.add(id);
        void (async () => {
          const res = await fetch(`/api/scenes/${sceneId}/files/${encodeURIComponent(id)}`).catch(
            () => null,
          );
          fetching.delete(id);
          if (!res?.ok) {
            if (attempt < 8 && !closed)
              setTimeout(() => loadFiles([e], attempt + 1), 1500 * (attempt + 1));
            return;
          }
          const blob = await res.blob();
          api.addFiles([
            { id, mimeType: blob.type, dataURL: await blobToDataURL(blob), created: Date.now() },
          ] as never);
        })();
      }
    };

    const send = () => {
      timer = null;
      if (!socket.connected || !["editor", "owner"].includes(roleRef.current)) return;
      const changed = (api.getSceneElementsIncludingDeleted() as unknown as El[]).filter(
        (e) => e.version > (sent.get(e.id) ?? -1),
      );
      if (!changed.length) return;
      for (const e of changed) sent.set(e.id, e.version);
      socket.emit("sync", { elements: changed });
    };
    const unsubscribe = api.onChange(() => {
      if (!timer) timer = setTimeout(send, SEND_EVERY_MS);
    });

    socket.on("connect", () => setConnected(true));
    socket.on("disconnect", () => {
      setConnected(false);
      peerMap.clear();
      showPeers();
    });
    socket.on("welcome", ({ role }: { role: Role }) => {
      if (role !== roleRef.current) cb.current.onRole(role);
      // anything changed while we were away goes out again
      sent.clear();
      for (const e of api.getSceneElementsIncludingDeleted()) sent.set(e.id, e.version);
      // catch up on persisted edits (e.g. MCP/AI writes) committed between SSR load and WS join
      void (async () => {
        const res = await fetch(`/api/scenes/${sceneId}`).catch(() => null);
        if (!res?.ok || closed) return;
        const body = (await res.json().catch(() => null)) as { elements?: El[] } | null;
        const incoming = body?.elements;
        if (!incoming?.length || closed) return;
        const merged = mod.reconcileElements(
          api.getSceneElementsIncludingDeleted(),
          incoming as never,
          api.getAppState(),
        );
        for (const e of incoming) sent.set(e.id, Math.max(sent.get(e.id) ?? -1, e.version));
        cb.current.onRemoteSync?.(incoming, "server");
        api.updateScene({ elements: merged, captureUpdate: mod.CaptureUpdateAction.NEVER });
        loadFiles(incoming);
      })();
    });
    socket.on("sync", ({ elements, from }: { elements: El[]; from?: string }) => {
      const merged = mod.reconcileElements(
        api.getSceneElementsIncludingDeleted(),
        elements as never,
        api.getAppState(),
      );
      for (const e of elements) sent.set(e.id, Math.max(sent.get(e.id) ?? -1, e.version));
      cb.current.onRemoteSync?.(elements, from ?? "peer");
      api.updateScene({ elements: merged, captureUpdate: mod.CaptureUpdateAction.NEVER });
      loadFiles(elements);
    });
    socket.on("peer", (p: Peer & { joined?: boolean }) => {
      peerMap.set(p.sid, {
        sid: p.sid,
        userId: p.userId,
        name: p.name,
        color: p.color,
        lock: p.lock,
      });
      showPeers();
      if (!p.joined) return;
      socket.emit("hello", { to: p.sid });
      if (["editor", "owner"].includes(roleRef.current)) {
        const since = Date.now() - RECENT_MS;
        const recent = (api.getSceneElementsIncludingDeleted() as unknown as El[]).filter(
          (e) => (e.updated ?? 0) > since,
        );
        if (recent.length) socket.emit("snapshot-to", { to: p.sid, elements: recent });
      }
    });
    socket.on("peer-left", ({ sid }: { sid: string }) => {
      const left = peerMap.get(sid);
      peerMap.delete(sid);
      showPeers();
      if (left && followingRef.current?.userId === left.userId) {
        const stillHere = [...peerMap.values()].some((p) => p.userId === left.userId);
        if (!stillHere) setFollowing(null);
      }
    });
    socket.on(
      "viewport",
      (vp: {
        scrollX: number;
        scrollY: number;
        zoom: number;
        width?: number;
        height?: number;
        userId: string;
      }) => {
        const target = followingRef.current;
        if (!target || target.userId !== vp.userId) return;
        const local = api.getAppState();
        // fit presenter's visible center & zoom gently to viewer's viewport
        let zoomVal = vp.zoom;
        let scrollX = vp.scrollX;
        let scrollY = vp.scrollY;
        if (vp.width && vp.height && local.width && local.height) {
          const cx = -vp.scrollX + vp.width / (2 * vp.zoom);
          const cy = -vp.scrollY + vp.height / (2 * vp.zoom);
          const fit = Math.min(local.width / vp.width, local.height / vp.height, 1);
          zoomVal = Math.min(Math.max(vp.zoom * fit, 0.1), 10);
          scrollX = local.width / (2 * zoomVal) - cx;
          scrollY = local.height / (2 * zoomVal) - cy;
        }
        api.updateScene({
          appState: { scrollX, scrollY, zoom: { value: zoomVal as never } },
          captureUpdate: mod.CaptureUpdateAction.NEVER,
        });
      },
    );
    socket.on(
      "spotlight",
      ({ active, userId, name }: { active: boolean; userId: string; name: string }) => {
        if (active) {
          setStoppedFollowing(null);
          setFollowing({ userId, name });
        } else if (followingRef.current?.userId === userId) {
          setFollowing(null);
        }
      },
    );
    socket.on("pointer", (p: NonNullable<Peer["pointer"]> & { sid: string }) => {
      const peer = peerMap.get(p.sid);
      if (!peer) return;
      peer.pointer = { x: p.x, y: p.y, button: p.button, tool: p.tool };
      showPeers(false);
    });
    socket.on("lock", ({ sid, elementId }: { sid: string; elementId: string | null }) => {
      const peer = peerMap.get(sid);
      if (!peer) return;
      peer.lock = elementId;
      showPeers();
    });
    socket.on("ai-status", (status: AiStatus) => setAiStatus(status));
    // comments or notes changed: their panels listen for this and fetch again
    socket.on("board-event", (e: { kind: string }) =>
      window.dispatchEvent(new CustomEvent("sab:board-event", { detail: e })),
    );
    socket.on("role", ({ role }: { role: Role }) => cb.current.onRole(role));
    socket.on("access-removed", () => cb.current.onRemoved("access"));
    socket.on("signed-out", () => cb.current.onRemoved("signed-out"));

    announce = (elementId) => socket.emit("lock", { elementId });
    claimFn = (elementId) =>
      new Promise<boolean>((resolve) => {
        if (!socket.connected) {
          resolve(true);
          return;
        }
        const t = setTimeout(() => resolve(true), 1200);
        socket.emit("render-claim", { elementId }, (ack: { ok?: boolean }) => {
          clearTimeout(t);
          resolve(Boolean(ack?.ok));
        });
      });
    releaseFn = (elementId) => socket.emit("render-release", { elementId });

    // local pan/wheel breaks "Follow me" automatically (non-blocking UX rule)
    const breakFollow = () => {
      const current = followingRef.current;
      if (!current) return;
      setFollowing(null);
      setStoppedFollowing(current);
    };
    const onLocalPan = (e: Event) => {
      if ((e.target as HTMLElement | null)?.closest?.(".excalidraw__canvas")) breakFollow();
    };
    window.addEventListener("wheel", onLocalPan, { capture: true, passive: true });
    window.addEventListener("pointerdown", onLocalPan, { capture: true, passive: true });

    // emit ephemeral viewport frames when spotlighting or when peers exist
    const vpTimer = setInterval(() => {
      if (!socket.connected) return;
      if (!spotlightRef.current && peerMap.size === 0) return;
      const now = Date.now();
      if (now - lastViewport.current < VIEWPORT_EVERY_MS) return;
      const st = api.getAppState();
      const key = `${Math.round(st.scrollX)}:${Math.round(st.scrollY)}:${st.zoom.value.toFixed(2)}:${st.width}:${st.height}`;
      if (key === lastVpKey.current) return;
      lastVpKey.current = key;
      lastViewport.current = now;
      socket.volatile.emit("viewport", {
        scrollX: st.scrollX,
        scrollY: st.scrollY,
        zoom: st.zoom.value,
        width: st.width,
        height: st.height,
      });
    }, VIEWPORT_EVERY_MS);

    return () => {
      closed = true;
      announce = null;
      claimFn = null;
      releaseFn = null;
      locks.clear();
      unsubscribe();
      clearInterval(vpTimer);
      window.removeEventListener("wheel", onLocalPan, { capture: true });
      window.removeEventListener("pointerdown", onLocalPan, { capture: true });
      if (timer) clearTimeout(timer);
      if (peersFrame) cancelAnimationFrame(peersFrame);
      socket.close();
      socketRef.current = null;
    };
  }, [api, mod, sceneId]);

  /** Excalidraw's onPointerUpdate: our cursor for the others */
  const onPointerUpdate = useCallback(
    (p: {
      pointer: { x: number; y: number; tool: "pointer" | "laser" };
      button: "down" | "up";
    }) => {
      const now = Date.now();
      if (now - lastPointer.current < POINTER_EVERY_MS) return;
      lastPointer.current = now;
      socketRef.current?.volatile.emit("pointer", {
        x: p.pointer.x,
        y: p.pointer.y,
        tool: p.pointer.tool,
        button: p.button,
      });
    },
    [],
  );

  const followUser = useCallback((target: FollowTarget | null) => {
    setStoppedFollowing(null);
    setFollowing(target);
  }, []);

  const dismissStoppedFollow = useCallback(() => setStoppedFollowing(null), []);

  const setSpotlight = useCallback((active: boolean) => {
    setSpotlightState(active);
    lastVpKey.current = "";
    socketRef.current?.emit("spotlight", { active });
  }, []);

  return {
    peers,
    connected,
    aiStatus,
    onPointerUpdate,
    following,
    stoppedFollowing,
    followUser,
    dismissStoppedFollow,
    spotlight,
    setSpotlight,
  };
}

// What clients may send the realtime server, checked before anything is relayed (ADR 0031).
// Pure, unit tested. The server never trusts a client for who it is or what it may do.

export const MAX_ELEMENTS = 50_000;
export const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;

export type Element = {
  id: string;
  type: string;
  version: number;
  versionNonce: number;
  [k: string]: unknown;
};

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): x is string =>
  typeof x === "string" && x.length > 0 && x.length <= max;
const int = (x: unknown): x is number => Number.isInteger(x);

/** Board elements as Excalidraw sends them (id, type, version, versionNonce), or null. */
export function elementsOf(payload: unknown): Element[] | null {
  if (!isObj(payload) || !Array.isArray(payload.elements)) return null;
  const list = payload.elements;
  if (list.length > MAX_ELEMENTS) return null;
  for (const e of list) {
    if (!isObj(e) || !str(e.id, 100) || !str(e.type, 50) || !int(e.version) || !int(e.versionNonce))
      return null;
  }
  return list as Element[];
}

export type Pointer = { x: number; y: number; button: "down" | "up"; tool: "pointer" | "laser" };

export function pointerOf(payload: unknown): Pointer | null {
  if (!isObj(payload)) return null;
  const { x, y, button, tool } = payload;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y))
    return null;
  return {
    x,
    y,
    button: button === "down" ? "down" : "up",
    tool: tool === "laser" ? "laser" : "pointer",
  };
}

/** The element someone is editing (soft lock, P2.2), or null when they stop. undefined = invalid. */
export function lockOf(payload: unknown): string | null | undefined {
  if (!isObj(payload)) return undefined;
  if (payload.elementId === null) return null;
  return str(payload.elementId, 100) ? payload.elementId : undefined;
}

/** A socket id to send to (Socket.IO ids are 20 url-safe characters). */
export const socketIdOf = (x: unknown): string | null =>
  typeof x === "string" && /^[\w-]{10,40}$/.test(x) ? x : null;

const PALETTE = [
  "#e03131",
  "#2f9e44",
  "#1971c2",
  "#f08c00",
  "#9c36b5",
  "#0c8599",
  "#e8590c",
  "#5c940d",
];

/** A stable color per person, so the same person looks the same on every screen. */
export function colorFor(userId: string): string {
  let h = 0;
  for (const c of userId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length] as string;
}

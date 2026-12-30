// Sabbora realtime (P2.1–P2.2, ADR 0031): relays board edits, cursors, presence and block locks
// between the people on the same board. It never trusts a client: the ticket says who you are,
// the database says what you may do (the same sceneAccess as the web), and that is re-checked
// whenever permissions change. Boards are saved by the web (merged PUT), not here.
import { createServer } from "node:http";
import { createDb, schema } from "@sabbora/db";
import { sceneAccess } from "@sabbora/db/access";
import { canEdit, type Role } from "@sabbora/shared";
import { verifyTicket } from "@sabbora/shared/ticket";
import { createAdapter } from "@socket.io/redis-adapter";
import { and, eq, gt, isNull } from "drizzle-orm";
import { createClient } from "redis";
import { Server, type Socket } from "socket.io";
import {
  colorFor,
  elementsOf,
  lockOf,
  MAX_MESSAGE_BYTES,
  pointerOf,
  socketIdOf,
  viewportOf,
} from "./protocol.ts";

const env = (name: string, fallback?: string) => {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`${name} is not set`);
  return v;
};
const APP_URL = env("APP_URL").replace(/\/+$/, "");
const APP_SECRET = env("APP_SECRET");
if (APP_SECRET.length < 32) throw new Error("APP_SECRET is too short");
const MAX_LINK_ROLE = env("MAX_LINK_ROLE", "commenter") as Role;
const PORT = Number(env("REALTIME_PORT", "3002"));
const REDIS_URL = process.env.REDIS_URL ?? "";
const PERMISSIONS_CHANNEL = "sab:permissions";
const SCENE_ELEMENTS_CHANNEL = "sab:scene-elements";
const SESSION_REVOKED_CHANNEL = "session:revoked";
const AI_STATUS_CHANNEL = "sab:ai-status";
/** comments or notes on a board changed (plan 0001): open editors fetch them again */
const BOARD_EVENT_CHANNEL = "sab:board-event";
const RECHECK_EVERY_MS = 60_000;
const RENDER_CLAIM_TTL_MS = 30_000;

/** Tracks which socket is currently rendering a pending rich block so tabs don't duplicate work. */
const renderClaims = new Map<string, { sid: string; expiresAt: number }>();

const { db } = createDb(env("DATABASE_URL"), { max: 5 });

type Data = {
  sessionId: string;
  userId: string;
  name: string;
  color: string;
  sceneId: string;
  role: Role;
  /** the Markdown block this person is editing (soft lock) */
  lock: string | null;
};
type Events = Record<string, (...a: unknown[]) => void>;
type S = Socket<Events, Events, Record<string, never>, Data>;

const room = (sceneId: string) => `scene:${sceneId}`;

/** The person behind a live session, or null (signed out, expired, deactivated). */
async function personFor(sessionId: string, userId: string) {
  const now = new Date();
  const [row] = await db
    .select({ user: schema.users })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(
      and(
        eq(schema.sessions.id, sessionId),
        eq(schema.sessions.userId, userId),
        eq(schema.sessions.kind, "user"),
        eq(schema.sessions.scope, "full"),
        isNull(schema.sessions.revokedAt),
        gt(schema.sessions.expiresAt, now),
        gt(schema.sessions.idleExpiresAt, now),
      ),
    );
  return row?.user.status === "active" ? row.user : null;
}

async function roleFor(sessionId: string, userId: string, sceneId: string): Promise<Role | null> {
  const user = await personFor(sessionId, userId);
  if (!user) return null;
  return (await sceneAccess(db, user, sceneId, MAX_LINK_ROLE))?.role ?? null;
}

const http = createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" }).end("ok");
    return;
  }
  res.writeHead(404).end();
});

const io = new Server(http, {
  path: "/socket.io",
  serveClient: false,
  maxHttpBufferSize: MAX_MESSAGE_BYTES,
  // the board page and this server share the app's origin (Caddy routes /socket.io here)
  allowRequest: (req, cb) => cb(null, req.headers.origin === new URL(APP_URL).origin),
});

if (REDIS_URL) {
  // several realtime instances share rooms through Valkey
  const pub = createClient({ url: REDIS_URL });
  const sub = pub.duplicate();
  pub.on("error", (e) => console.warn("[realtime] valkey:", (e as Error).message));
  sub.on("error", (e) => console.warn("[realtime] valkey:", (e as Error).message));
  await Promise.all([pub.connect(), sub.connect()]);
  io.adapter(createAdapter(pub, sub));

  // permission changes and revoked sessions, published by the web (apps/web/src/lib/live-events.ts)
  const events = pub.duplicate();
  events.on("error", () => {});
  await events.connect();
  await events.subscribe(PERMISSIONS_CHANNEL, (message) => {
    let scope: { sceneId?: string } = {};
    try {
      scope = JSON.parse(message) as { sceneId?: string };
    } catch {}
    void recheckAll(scope.sceneId);
  });
  // elements the web wrote itself (MCP tools): every editor of the board gets them, as from a peer.
  // Each instance sends to its own sockets only; the adapter would repeat it on every instance.
  await events.subscribe(SCENE_ELEMENTS_CHANNEL, (message) => {
    let body: { sceneId?: unknown; elements?: unknown } = {};
    try {
      body = JSON.parse(message) as typeof body;
    } catch {}
    const elements = elementsOf(body);
    if (typeof body.sceneId !== "string" || !elements) return;
    io.local.to(room(body.sceneId)).emit("sync", { elements, from: "server" });
  });
  await events.subscribe(SESSION_REVOKED_CHANNEL, (sessionId) => {
    for (const s of localSockets())
      if (s.data.sessionId === sessionId) {
        s.emit("signed-out");
        s.disconnect(true);
      }
  });
  await events.subscribe(AI_STATUS_CHANNEL, (message) => {
    let body: { sceneId?: unknown } = {};
    try {
      body = JSON.parse(message) as typeof body;
    } catch {}
    if (typeof body.sceneId !== "string") return;
    io.local.to(room(body.sceneId)).emit("ai-status", body);
  });
  await events.subscribe(BOARD_EVENT_CHANNEL, (message) => {
    let body: { sceneId?: unknown; kind?: unknown } = {};
    try {
      body = JSON.parse(message) as typeof body;
    } catch {}
    if (typeof body.sceneId !== "string" || (body.kind !== "comments" && body.kind !== "notes"))
      return;
    io.local.to(room(body.sceneId)).emit("board-event", { kind: body.kind });
  });
}

const localSockets = () => [...io.of("/").sockets.values()] as S[];

/** Re-reads the role of everyone connected here (to one board, or all) and tells them. */
async function recheck(s: S) {
  const role = await roleFor(s.data.sessionId, s.data.userId, s.data.sceneId).catch(
    () => s.data.role,
  );
  if (!role) {
    s.emit("access-removed");
    s.disconnect(true);
    return;
  }
  if (role !== s.data.role) {
    s.data.role = role;
    if (!canEdit(role) && s.data.lock) {
      s.data.lock = null;
      s.to(room(s.data.sceneId)).emit("lock", { sid: s.id, elementId: null });
    }
    s.emit("role", { role });
  }
}
async function recheckAll(sceneId?: string) {
  await Promise.all(
    localSockets()
      .filter((s) => !sceneId || s.data.sceneId === sceneId)
      .map(recheck),
  );
}
setInterval(() => void recheckAll(), RECHECK_EVERY_MS).unref();

io.use(async (socket, next) => {
  const ticket = verifyTicket(String(socket.handshake.auth?.ticket ?? ""), APP_SECRET);
  if (!ticket) return next(new Error("bad ticket"));
  const user = await personFor(ticket.sessionId, ticket.userId).catch(() => null);
  if (!user) return next(new Error("signed out"));
  const access = await sceneAccess(db, user, ticket.sceneId, MAX_LINK_ROLE).catch(() => null);
  if (!access) return next(new Error("no access"));
  Object.assign(socket.data, {
    sessionId: ticket.sessionId,
    userId: user.id,
    name: user.name,
    color: colorFor(user.id),
    sceneId: ticket.sceneId,
    role: access.role,
    lock: null,
  } satisfies Data);
  next();
});

io.on("connection", (raw) => {
  const s = raw as S;
  const r = room(s.data.sceneId);
  const me = () => ({
    sid: s.id,
    userId: s.data.userId,
    name: s.data.name,
    color: s.data.color,
    lock: s.data.lock,
  });
  void s.join(r);
  s.emit("welcome", { sid: s.id, role: s.data.role, color: s.data.color });
  // the others say hello back (so the newcomer sees them) and send their recent edits
  s.to(r).emit("peer", { ...me(), joined: true });

  const editor = () => canEdit(s.data.role);
  const refuse = (ack: unknown, error: string) => {
    if (typeof ack === "function") ack({ error });
    else s.emit("refused", { error });
  };

  s.on("sync", (payload: unknown, ack?: unknown) => {
    if (!editor()) return refuse(ack, "read-only");
    const elements = elementsOf(payload);
    if (!elements) return refuse(ack, "invalid elements");
    s.to(r).emit("sync", { elements, from: s.id });
    if (typeof ack === "function") ack({ ok: true });
  });

  // edits a newcomer may not have yet (made since the page was loaded), sent to them only
  s.on("snapshot-to", (payload: unknown) => {
    if (!editor()) return;
    const to = socketIdOf((payload as { to?: unknown } | null)?.to);
    const elements = elementsOf(payload);
    if (to && elements) io.to(to).except(s.id).emit("sync", { elements, from: s.id });
  });

  s.on("hello", (payload: unknown) => {
    const to = socketIdOf((payload as { to?: unknown } | null)?.to);
    if (to) io.to(to).emit("peer", me());
  });

  s.on("pointer", (payload: unknown) => {
    const p = pointerOf(payload);
    if (p)
      s.volatile.to(r).emit("pointer", { ...p, sid: s.id, name: s.data.name, color: s.data.color });
  });

  // Follow me / Spotlight: ephemeral viewport frames sent over volatile channel (drop stale frames)
  let lastViewportAt = 0;
  s.on("viewport", (payload: unknown) => {
    // ~30 frames a second is plenty for Follow me; drop floods from one socket (plan 0004 E3)
    const now = Date.now();
    if (now - lastViewportAt < 30) return;
    lastViewportAt = now;
    const vp = viewportOf(payload);
    if (vp)
      s.volatile
        .to(r)
        .emit("viewport", { ...vp, sid: s.id, userId: s.data.userId, name: s.data.name });
  });

  s.on("spotlight", (payload: unknown) => {
    if (!editor()) return;
    const active = Boolean((payload as { active?: unknown } | null)?.active);
    s.to(r).emit("spotlight", {
      active,
      sid: s.id,
      userId: s.data.userId,
      name: s.data.name,
    });
  });

  s.on("lock", (payload: unknown) => {
    const elementId = lockOf(payload);
    if (elementId === undefined || (elementId !== null && !editor())) return;
    s.data.lock = elementId;
    s.to(r).emit("lock", { sid: s.id, elementId, name: s.data.name });
  });

  // lightweight claim so two open browser tabs don't both render the same pending AI block
  s.on("render-claim", (payload: unknown, ack?: unknown) => {
    const elementId = (payload as { elementId?: unknown } | null)?.elementId;
    if (typeof elementId !== "string" || !editor()) {
      if (typeof ack === "function") ack({ ok: false });
      return;
    }
    const key = `${s.data.sceneId}:${elementId}`;
    const now = Date.now();
    const cur = renderClaims.get(key);
    if (cur && cur.sid !== s.id && cur.expiresAt > now) {
      if (typeof ack === "function") ack({ ok: false });
      return;
    }
    renderClaims.set(key, { sid: s.id, expiresAt: now + RENDER_CLAIM_TTL_MS });
    if (typeof ack === "function") ack({ ok: true });
  });

  s.on("render-release", (payload: unknown) => {
    const elementId = (payload as { elementId?: unknown } | null)?.elementId;
    if (typeof elementId !== "string") return;
    const key = `${s.data.sceneId}:${elementId}`;
    if (renderClaims.get(key)?.sid === s.id) renderClaims.delete(key);
  });

  s.on("disconnect", () => {
    for (const [k, v] of renderClaims) {
      if (v.sid === s.id) renderClaims.delete(k);
    }
    io.to(r).emit("peer-left", { sid: s.id });
  });
});

http.listen(PORT, () =>
  console.info(`[realtime] listening on :${PORT}${REDIS_URL ? " (valkey adapter)" : ""}`),
);
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    io.close();
    process.exit(0);
  });

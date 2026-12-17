// Draws a server-engine diagram (PlantUML) for a board's editor: spec 03 §6.2, ADR 0028.
// POST { engine, source, look } → { svg }. Anyone who can open the board (viewers read notes with
// diagrams too); a per-user budget limits load. The source goes to our Kroki only.

import {
  allowRender,
  CACHE_TTL_S,
  DiagramError,
  isServerEngine,
  MAX_SOURCE,
  renderKey,
  renderOnKroki,
} from "@sabbora/rich-blocks/diagrams-server";
import type { NextRequest } from "next/server";
import { sceneForUser } from "../../../../../lib/access.ts";
import { getDb } from "../../../../../lib/db.ts";
import { getEnv } from "../../../../../lib/env.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../lib/http.ts";
import { type Valkey, valkey } from "../../../../../lib/valkey.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

const PER_MINUTE = 60;
/** renders per user per minute: a Valkey counter (all instances), else this instance's memory */
async function allowed(cache: Valkey | null, userId: string) {
  if (!cache) return allowRender(userId, Date.now(), PER_MINUTE);
  try {
    const key = `sab:rl:diagram:${userId}:${Math.floor(Date.now() / 60_000)}`;
    const n = await cache.incr(key);
    if (n === 1) await cache.expire(key, 70);
    return n <= PER_MINUTE;
  } catch {
    return allowRender(userId, Date.now(), PER_MINUTE);
  }
}

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const access = await sceneForUser(getDb(), user, sceneId);
    if (!access) throw new HttpError(404, "not found");
    const raw = await readBody(req, MAX_SOURCE * 2 + 1_000);
    let input: { engine?: unknown; source?: unknown; look?: unknown };
    try {
      input = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      throw new HttpError(400, "invalid request");
    }
    const { engine, source } = input;
    if (!isServerEngine(engine) || typeof source !== "string")
      throw new HttpError(400, "unknown diagram engine");
    const look = input.look === "hand-drawn" ? "hand-drawn" : "clean";
    // the same diagram is drawn once: cached in Valkey (shared by every instance) for 30 days
    const cache = await valkey();
    const key = await renderKey(engine, look, source);
    const hit = await cache?.get(key).catch(() => null);
    if (hit)
      return Response.json(
        { svg: hit },
        { headers: { "cache-control": "no-store", "x-sabbora-cache": "hit" } },
      );
    if (!(await allowed(cache, user.id)))
      throw new HttpError(429, "too many diagrams, try again in a minute");
    try {
      const svg = await renderOnKroki(getEnv().KROKI_URL, engine, source, look);
      await cache?.set(key, svg, { EX: CACHE_TTL_S }).catch(() => {});
      return Response.json(
        { svg },
        { headers: { "cache-control": "no-store", "x-sabbora-cache": "miss" } },
      );
    } catch (e) {
      if (e instanceof DiagramError) throw new HttpError(e.status, e.message);
      throw e;
    }
  });
}

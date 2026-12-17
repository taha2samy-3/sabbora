// Events for the realtime server (spec 04 §6.4 "live permission changes", ADR 0031).
// Published on Valkey; without Valkey there is no realtime server to tell.
import { valkey } from "./valkey.ts";

export const PERMISSIONS_CHANNEL = "sab:permissions";
export const SESSION_REVOKED_CHANNEL = "session:revoked";
export const SCENE_ELEMENTS_CHANNEL = "sab:scene-elements";

/** Someone's access may have changed: on one board, or anywhere (groups, folders). */
export async function permissionsChanged(scope: { sceneId?: string }) {
  const v = await valkey();
  await v?.publish(PERMISSIONS_CHANNEL, JSON.stringify(scope)).catch(() => undefined);
}

export async function sessionRevoked(sessionId: string) {
  const v = await valkey();
  await v?.publish(SESSION_REVOKED_CHANNEL, sessionId).catch(() => undefined);
}

/** elements the server wrote (the MCP tools, ADR 0034): open editors take them live */
export async function sceneElementsChanged(sceneId: string, elements: unknown[]) {
  if (!elements.length) return;
  const v = await valkey();
  await v
    ?.publish(SCENE_ELEMENTS_CHANNEL, JSON.stringify({ sceneId, elements }))
    .catch(() => undefined);
}

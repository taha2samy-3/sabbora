// Server-side diagram engines through our own Kroki (spec 03 §6, ADR 0028). The board text goes
// only to the Kroki container on the internal network. The SVG that comes back is checked here
// and re-serialized inert by the client before it is drawn or uploaded.

/** engines served by Kroki; the fence language → Kroki's path */
export const SERVER_ENGINES = {
  plantuml: "plantuml",
  puml: "plantuml",
  d2: "d2",
  dot: "graphviz",
  graphviz: "graphviz",
  c4plantuml: "c4plantuml",
  erd: "erd",
} as const;
export type ServerEngine = keyof typeof SERVER_ENGINES;
export const isServerEngine = (x: unknown): x is ServerEngine =>
  typeof x === "string" && Object.hasOwn(SERVER_ENGINES, x);

export const MAX_SOURCE = 50_000; // bytes
export const MAX_SVG = 2_000_000; // bytes
export const TIMEOUT_MS = 5_000;

/** markup an engine must never hand back; links are fine here, the client drops them */
const DANGER =
  /<\s*(script|foreignObject|iframe|embed|object|audio|video)\b|\son[a-z]+\s*=|javascript\s*:|<!ENTITY/i;

export class DiagramError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** PlantUML's look: the board's hand-drawn style maps to its `handwritten` option */
export function plantumlSource(source: string, look: "hand-drawn" | "clean") {
  if (look !== "hand-drawn") return source;
  const lines = source.split("\n");
  const start = lines.findIndex((l) => /^\s*@start\w+/.test(l));
  if (start < 0) return `!option handwritten true\n${source}`;
  lines.splice(start + 1, 0, "!option handwritten true");
  return lines.join("\n");
}

/** The engine's own error text, short and on one line */
const shortError = (text: string) =>
  text.replace(/\s+/g, " ").trim().slice(0, 300) || "the diagram could not be drawn";

export async function renderOnKroki(
  krokiUrl: string,
  engine: ServerEngine,
  source: string,
  look: "hand-drawn" | "clean",
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (!krokiUrl) throw new DiagramError(503, "PlantUML is not set up on this server");
  if (new TextEncoder().encode(source).length > MAX_SOURCE)
    throw new DiagramError(413, "the diagram is too long (50 KB at most)");
  const body = engine === "plantuml" || engine === "puml" ? plantumlSource(source, look) : source;
  let res: Response;
  try {
    res = await fetchImpl(`${krokiUrl}/${SERVER_ENGINES[engine]}/svg`, {
      method: "POST",
      headers: { "content-type": "text/plain; charset=utf-8", accept: "image/svg+xml" },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
  } catch (e) {
    const timeout = (e as Error).name === "TimeoutError";
    throw new DiagramError(
      timeout ? 504 : 503,
      timeout ? "the diagram took too long to draw" : "the diagram server is not reachable",
    );
  }
  const text = await res.text();
  if (text.length > MAX_SVG) throw new DiagramError(502, "the drawing is too large");
  if (!res.ok) throw new DiagramError(422, shortError(text));
  const svg = text.replace(/^\s*<\?xml[^>]*\?>\s*/, "");
  if (!/^<svg[\s>]/.test(svg)) throw new DiagramError(502, "the engine returned no drawing");
  if (DANGER.test(svg)) throw new DiagramError(502, "the drawing has unsafe content");
  return svg;
}

/** cache key for a rendered diagram: engine, look and the exact source */
export const renderKey = async (engine: ServerEngine, look: string, source: string) => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${SERVER_ENGINES[engine]}\0${look}\0${source}`),
  );
  return `sab:diagram:${Buffer.from(digest).toString("base64url")}`;
};
export const CACHE_TTL_S = 30 * 24 * 3600;

/** a small per-user budget so one tab can't keep the engine busy (in memory: one instance) */
const used = new Map<string, { at: number; n: number }>();
export function allowRender(userId: string, now = Date.now(), perMinute = 60) {
  const u = used.get(userId);
  if (!u || now - u.at > 60_000) {
    used.set(userId, { at: now, n: 1 });
    if (used.size > 10_000) used.clear();
    return true;
  }
  u.n++;
  return u.n <= perMinute;
}

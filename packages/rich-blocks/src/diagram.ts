"use client";
// One entry point for diagram fences in Markdown (blocks and notes): Mermaid runs in the browser,
// PlantUML on our own Kroki through the board's API (spec 03 §3, ADR 0028). Both come back as
// an inert SVG (see mermaid.ts).
import { type DiagramLook, type DiagramResult, inertSvg, renderMermaid } from "./mermaid.ts";

/** fence language → the name shown in errors */
export const DIAGRAM_LANGS: Record<string, string> = {
  mermaid: "Mermaid",
  plantuml: "PlantUML",
  puml: "PlantUML",
  d2: "D2",
  dot: "Graphviz",
  graphviz: "Graphviz",
  c4plantuml: "C4 PlantUML",
  erd: "ERD",
};
export const DIAGRAM_SELECTOR = Object.keys(DIAGRAM_LANGS)
  .map((l) => `pre > code.language-${l}`)
  .join(",");

export const diagramLang = (code: Element) =>
  Array.from(code.classList)
    .map((c) => c.replace(/^language-/, ""))
    .find((l) => l in DIAGRAM_LANGS) ?? "mermaid";

// where server engines render: the host app owns the URL (the board's diagrams API)
let endpoint: () => string | undefined = () => undefined;
/** Set the URL that POSTs {engine, source, look} → {svg} (undefined: no server rendering) */
export function setDiagramEndpoint(url: () => string | undefined) {
  endpoint = url;
}

const server = new Map<string, Promise<DiagramResult>>();
function renderOnServer(engine: string, source: string, look: DiagramLook) {
  const url = endpoint();
  const key = `${url}|${engine}|${look}|${source}`;
  const hit = server.get(key);
  if (hit) return hit;
  const run = (async (): Promise<DiagramResult> => {
    if (!url) return { ok: false, error: "diagrams need a board" };
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ engine, source, look }),
      });
      const body = (await res.json().catch(() => ({}))) as { svg?: string; error?: string };
      if (!res.ok || !body.svg) return { ok: false, error: body.error ?? `error ${res.status}` };
      return inertSvg(body.svg);
    } catch {
      return { ok: false, error: "the diagram server is not reachable" };
    }
  })();
  server.set(key, run);
  // failures are retried next time (the server may be back)
  void run.then((r) => r.ok || server.delete(key));
  if (server.size > 100) server.delete(server.keys().next().value as string);
  return run;
}

export function renderDiagram(
  lang: string,
  source: string,
  opts: { look: DiagramLook; fontFamily: string; color: string },
): Promise<DiagramResult> {
  if (lang === "mermaid") return renderMermaid(source, opts);
  return renderOnServer(lang, source, opts.look);
}

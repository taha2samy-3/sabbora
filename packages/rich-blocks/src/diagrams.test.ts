import { describe, expect, it } from "vitest";
import {
  allowRender,
  type DiagramError,
  isServerEngine,
  plantumlSource,
  renderOnKroki,
} from "./diagrams.ts";

const reply = (body: string, status = 200) =>
  (async () => new Response(body, { status })) as unknown as typeof fetch;

describe("server diagrams", () => {
  it("knows only its engines", () => {
    expect(isServerEngine("plantuml")).toBe(true);
    expect(isServerEngine("puml")).toBe(true);
    expect(isServerEngine("d2")).toBe(true);
    expect(isServerEngine("dot")).toBe(true);
    expect(isServerEngine("graphviz")).toBe(true);
    expect(isServerEngine("c4plantuml")).toBe(true);
    expect(isServerEngine("erd")).toBe(true);
    expect(isServerEngine("toString")).toBe(false);
    expect(isServerEngine("unknown")).toBe(false);
  });

  it("hand-drawn look adds PlantUML's handwritten skin after @startuml", () => {
    expect(plantumlSource("@startuml\nA -> B\n@enduml", "hand-drawn")).toBe(
      "@startuml\n!option handwritten true\nA -> B\n@enduml",
    );
    expect(plantumlSource("A -> B", "hand-drawn")).toBe("!option handwritten true\nA -> B");
    expect(plantumlSource("A -> B", "clean")).toBe("A -> B");
  });

  it("returns the SVG without the XML header, sends to the right path", async () => {
    let url = "";
    const f = (async (u: string) => {
      url = u;
      return new Response('<?xml version="1.0"?>\n<svg viewBox="0 0 1 1"><text>A</text></svg>');
    }) as unknown as typeof fetch;
    expect(await renderOnKroki("http://kroki:8000", "puml", "A -> B", "clean", f)).toBe(
      '<svg viewBox="0 0 1 1"><text>A</text></svg>',
    );
    expect(url).toBe("http://kroki:8000/plantuml/svg");
  });

  it("refuses unsafe output, errors, big sources and a missing server", async () => {
    const fail = (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e: DiagramError) => e.status,
      );
    expect(
      await fail(
        renderOnKroki("http://k", "plantuml", "x", "clean", reply("<svg><script>1</script></svg>")),
      ),
    ).toBe(502);
    expect(
      await fail(renderOnKroki("http://k", "plantuml", "x", "clean", reply('<svg onload="x()"/>'))),
    ).toBe(502);
    expect(
      await fail(renderOnKroki("http://k", "plantuml", "x", "clean", reply("<html>no</html>"))),
    ).toBe(502);
    expect(
      await fail(renderOnKroki("http://k", "plantuml", "x", "clean", reply("Syntax Error?", 400))),
    ).toBe(422);
    expect(
      await fail(
        renderOnKroki("http://k", "plantuml", "x".repeat(50_001), "clean", reply("<svg/>")),
      ),
    ).toBe(413);
    expect(await fail(renderOnKroki("", "plantuml", "x", "clean", reply("<svg/>")))).toBe(503);
  });

  it("limits renders per user per minute", () => {
    const t = 1_000_000;
    for (let i = 0; i < 60; i++) expect(allowRender("u-limit", t)).toBe(true);
    expect(allowRender("u-limit", t + 10)).toBe(false);
    expect(allowRender("u-limit", t + 61_000)).toBe(true);
  });
});

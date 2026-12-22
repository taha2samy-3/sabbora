// Built-in reusable board templates & components (P3.5) available to both AI/MCP and UI.

import { withMeta } from "./cad.ts";
import { type El, label, linear, markdownBlock, shape } from "./elements.ts";

export type BuiltinTemplate = {
  id: string;
  name: string;
  description: string;
  tags: string[];
  build: (offsetX?: number, offsetY?: number) => El[];
};

const tag = (els: El[], layer: string) => els.map((e) => withMeta(e, { layer, owner: "ai" }));

type Shape = ReturnType<typeof shape>;

/** A bound arrow between two shapes: both list it in boundElements, so it follows them. */
export function connect(from: Shape, to: Shape) {
  const arrow = linear("arrow", { from, to });
  for (const end of [from, to])
    end.boundElements = [...(end.boundElements ?? []), { id: arrow.id, type: "arrow" }];
  return arrow;
}

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    id: "system_design",
    name: "System Architecture",
    description: "Clients → Edge/Gateway → Services → Data stores with bound arrows.",
    tags: ["architecture", "backend", "system"],
    build: (ox = 0, oy = 0) => {
      const client = shape("rectangle", ox, oy + 60, 180, 80, { backgroundColor: "#e7f5ff" });
      const api = shape("rectangle", ox + 260, oy + 60, 190, 80, { backgroundColor: "#fff4e6" });
      const svc = shape("rectangle", ox + 530, oy + 60, 190, 80, { backgroundColor: "#ebfbee" });
      const db = shape("ellipse", ox + 800, oy + 50, 170, 100, { backgroundColor: "#f3f0ff" });
      const a1 = connect(client, api);
      const a2 = connect(api, svc);
      const a3 = connect(svc, db);
      return tag(
        [
          client,
          label(client, "Web / Mobile"),
          api,
          label(api, "API Gateway"),
          svc,
          label(svc, "Core Service"),
          db,
          label(db, "Database"),
          a1,
          a2,
          a3,
        ] as unknown as El[],
        "architecture",
      );
    },
  },
  {
    id: "flowchart",
    name: "Decision Flowchart",
    description: "Start → Process → Decision diamond → Yes/No outcomes.",
    tags: ["flow", "process", "decision"],
    build: (ox = 0, oy = 0) => {
      const s = shape("ellipse", ox, oy + 60, 150, 70, { backgroundColor: "#d3f9d8" });
      const p = shape("rectangle", ox + 220, oy + 60, 180, 70, { backgroundColor: "#e7f5ff" });
      const d = shape("diamond", ox + 470, oy + 35, 160, 120, { backgroundColor: "#fff3bf" });
      const ok = shape("rectangle", ox + 710, oy, 160, 70, { backgroundColor: "#ebfbee" });
      const no = shape("rectangle", ox + 710, oy + 120, 160, 70, { backgroundColor: "#ffe3e3" });
      return tag(
        [
          s,
          label(s, "Start"),
          p,
          label(p, "Validate Input"),
          d,
          label(d, "Valid?"),
          ok,
          label(ok, "Approve"),
          no,
          label(no, "Reject"),
          connect(s, p),
          connect(p, d),
          connect(d, ok),
          connect(d, no),
        ] as unknown as El[],
        "flow",
      );
    },
  },
  {
    id: "erd",
    name: "Entity Relationship Diagram (ERD)",
    description: "Mermaid ERD block pre-configured with Users, Orders, and Items.",
    tags: ["database", "erd", "mermaid"],
    build: (ox = 0, oy = 0) =>
      tag(
        [
          markdownBlock(
            "```mermaid\nerDiagram\n  USER ||--o{ ORDER : places\n  ORDER ||--|{ ORDER_ITEM : contains\n  USER {\n    string id PK\n    string email\n  }\n  ORDER {\n    string id PK\n    string status\n  }\n```",
            ox,
            oy,
            { width: 720 },
          ) as unknown as El,
        ],
        "architecture",
      ),
  },
  {
    id: "sequence",
    name: "Sequence Diagram",
    description: "Mermaid sequence flow between Client, API, and Database.",
    tags: ["sequence", "api", "mermaid"],
    build: (ox = 0, oy = 0) =>
      tag(
        [
          markdownBlock(
            "```mermaid\nsequenceDiagram\n  Client->>API: POST /login\n  API->>DB: Verify user\n  DB-->>API: User record\n  API-->>Client: 200 OK (token)\n```",
            ox,
            oy,
            { width: 720 },
          ) as unknown as El,
        ],
        "flow",
      ),
  },
  {
    id: "sprint_retro",
    name: "Sprint Retrospective",
    description: "Three columns: Went Well, Improve, Action Items.",
    tags: ["agile", "retro", "team"],
    build: (ox = 0, oy = 0) => {
      const c1 = shape("rectangle", ox, oy, 260, 340, { backgroundColor: "#ebfbee" });
      const c2 = shape("rectangle", ox + 300, oy, 260, 340, { backgroundColor: "#fff4e6" });
      const c3 = shape("rectangle", ox + 600, oy, 260, 340, { backgroundColor: "#e7f5ff" });
      return tag(
        [
          c1,
          label(c1, "Went Well"),
          c2,
          label(c2, "To Improve"),
          c3,
          label(c3, "Action Items"),
        ] as unknown as El[],
        "planning",
      );
    },
  },
  {
    id: "floor_plan",
    name: "Room / Floor Plan Starter",
    description: "Scaled outer room rectangle with CAD grid styling.",
    tags: ["cad", "floor-plan", "room"],
    build: (ox = 0, oy = 0) => {
      const room = shape("rectangle", ox, oy, 600, 400, {
        strokeColor: "#1e1e1e",
        strokeWidth: 4,
        roughness: 0,
      });
      const desk = shape("rectangle", ox + 40, oy + 40, 180, 90, {
        strokeColor: "#495057",
        backgroundColor: "#f8f9fa",
        roughness: 0,
      });
      return tag([room, desk, label(desk, "Desk (1.8m × 0.9m)", 14)] as unknown as El[], "layout");
    },
  },
];

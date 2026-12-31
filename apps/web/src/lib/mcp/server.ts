// The Sabbora MCP server (ADR 0034 + ADR 0039 + CAD/Workspace upgrades):
// tools an AI assistant uses to explore spaces/folders, draw with AutoCAD-like precision,
// inspect layout/text fit, write Markdown & diagrams, upload images/raw SVGs, and leave notes.
import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { imageMarkdown } from "@sabbora/rich-blocks/images";
import { z } from "zod";
import { boardLink } from "../board-links.ts";
import { getDb } from "../db.ts";
import { getEnv } from "../env.ts";
import { HttpError } from "../http.ts";
import { noteColorSchema } from "../note-style.ts";
import { getBoardLocation, listBoardsWithLocation } from "../workspace-ops.ts";
import {
  type Actor,
  addNote,
  boardThumbnail,
  createBoard,
  liveElements,
  mutateBoard,
  openBoard,
  storeImage,
} from "./board-ops.ts";
import {
  type DetailLevel,
  describeElement,
  inspectLayout,
  metaOf,
  rerouteBoundArrows,
  routeArrowPoints,
  snap,
  withMeta,
} from "./cad.ts";
import { registerCollabMcpTools } from "./collab-tools.ts";
import { registerDocMcpTools } from "./doc-tools.ts";
import {
  bump,
  type El,
  image,
  label,
  linear,
  markdownBlock,
  measureText,
  shape,
  text,
} from "./elements.ts";
import { type Box, boxesOf, boxOf, findSpot, inArea, spaceOf } from "./layout.ts";
import { registerLibraryMcpTools } from "./library-tools.ts";
import { registerExtraMcpTools } from "./server-extras.ts";
import { analyzeTextFit, smartMarkdownWidth } from "./text-metrics.ts";

const INSTRUCTIONS = `Sabbora is a collaborative whiteboard (Excalidraw) with spaces/folders, Markdown blocks, diagrams, and notes.

Workspace & folders (ALWAYS check first)
- Before creating a board, call get_workspace_tree (or list_spaces / list_folders) to understand
  where it belongs. Reuse an existing folder or create one with create_folder (supports nested
  paths like "Projects/2026/Backend").
- get_board returns location (space, folder_path, breadcrumbs, folder_rules, style_defaults).
  Follow any folder_rules and style_defaults when drawing.

Space, CAD precision & text sizing
- Coordinates are scene pixels: x grows right, y grows down. Keep 40-80px between items.
- Use get_board with detail: "summary" | "standard" | "cad". Use "cad" to inspect exact line
  segments, lengths, angles, edge anchors, styles, layers, and full text-fit diagnostics.
- Use inspect_layout after drawing to catch overlaps, cramped/overflowing Arabic or English text,
  tall-narrow Markdown blocks, or crossing arrows.
- Use measure_markdown before placing wide tables/code/Arabic docs to pick the cleanest width.
- Never guess coordinates beside existing work: pass at: { beside: <element id>, side, gap }.
- Prefer apply_board_ops when making multiple edits at once (one atomic transaction, zero flicker).
  Pass dry_run: true to preview boxes and layout issues before modifying the board.
- Use add_shapes with fit_text: true (expands shapes so labels fit comfortably), snap_grid, and
  routing: "orthogonal" | "avoid" to route arrows around obstacles.
- Use add_svg to place raw <svg>...</svg> XML directly (no base64 needed). Use upload_image for
  raster images (mime_type is auto-detected from bytes).

Content & prompts
- A whiteboard is a 2D spatial canvas, NOT a Word document! Lay out 3-5 visual stations side-by-side
  horizontally: big drawings first, short bite-sized explanations right beside them (add_explanation).
  Avoid stacking giant tables or wrapping everything in wireframe frames.
- In Mermaid sequenceDiagram messages, avoid semicolons (;) and angle brackets (< >) — they break parsing.
- Diagrams supported in fences & add_diagram: mermaid, plantuml, d2, dot/graphviz, c4plantuml, erd.
- Icons for well-known things (Kubernetes, RabbitMQ, PostgreSQL, Redis, React, cloud services),
  in this order:
  1. list_library: items you already have (editable shapes). Use one only if its name matches.
  2. search_library_catalog + install_library: a catalog library that names the item.
  3. search_icons + place_icons: the official logo as an SVG image, downloaded and checked
     by the server (colored "logos:" / "devicon:" sets first, plain mark before wordmark).
  4. A plain shape with the name as its label.
  place_library_items / place_icons answer anchor_id per copy: connect them with add_shapes
  arrows using from_id / to_id (labelled with what flows). Size icons alike (≈80-120 px) and
  give each a caption (label) saying its role, e.g. "orders queue · StatefulSet".
- Comments: list_comments shows review threads; answer with reply_comment, resolve_comment when
  done, add_comment to ask or point at an element. Notes (add_note) are for longer documents.
- Presentation: every frame is a slide (create_frame); list_slides / reorder_slides set the order.
- Prompts: explain_with_drawings, draw_architecture, draw_with_icons, review_board,
  answer_comments, make_presentation.`;

const color = z
  .string()
  .regex(/^(#[0-9a-fA-F]{3,8}|transparent)$/)
  .describe("CSS hex color like #1e1e1e, or transparent");
const atInput = z
  .object({
    beside: z.string().describe("an element id: place next to it"),
    side: z.enum(["right", "left", "below", "above"]).optional().describe("default right"),
    gap: z.number().min(0).max(400).optional().describe("px between them, default 48"),
  })
  .describe("instead of x/y: the nearest free spot beside an element (nothing gets covered)");
const shapeInput = z.object({
  type: z.enum(["rectangle", "ellipse", "diamond", "text", "arrow", "line"]),
  ref: z
    .string()
    .max(50)
    .optional()
    .describe("your own name for it, so arrows in the same call can use from_ref/to_ref"),
  x: z.number().optional().describe("left (or the first point of an arrow without from/to)"),
  y: z.number().optional(),
  width: z.number().positive().max(10_000).optional(),
  height: z.number().positive().max(10_000).optional(),
  text: z
    .string()
    .max(5_000)
    .optional()
    .describe("the text of a text element, a label inside a shape, or the text on an arrow"),
  font_size: z.number().min(8).max(200).optional(),
  font: z.enum(["hand", "normal", "code"]).optional(),
  stroke_color: color.optional(),
  background_color: color.optional(),
  fill_style: z.enum(["solid", "hachure", "cross-hatch"]).optional(),
  stroke_style: z.enum(["solid", "dashed", "dotted"]).optional(),
  stroke_width: z.number().min(1).max(16).optional(),
  roughness: z
    .number()
    .int()
    .min(0)
    .max(2)
    .optional()
    .describe("0 = straight lines, 1 = sketchy (default)"),
  points: z
    .array(z.tuple([z.number(), z.number()]))
    .max(200)
    .optional()
    .describe("arrow/line points in scene coordinates"),
  from_id: z.string().optional().describe("arrow: start on this existing element"),
  to_id: z.string().optional(),
  from_ref: z.string().optional().describe("arrow: start on a shape made earlier in this call"),
  to_ref: z.string().optional(),
  routing: z
    .enum(["straight", "orthogonal", "avoid"])
    .optional()
    .describe("arrow routing style (default straight; avoid detours around obstacles)"),
  layer: z.string().max(60).optional(),
  frame_id: z.string().optional(),
  link: z.string().max(2000).optional(),
});

const json = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});
const fail = (e: unknown) => ({
  isError: true,
  content: [
    {
      type: "text" as const,
      text: e instanceof HttpError || e instanceof Error ? e.message : String(e),
    },
  ],
});
/** run a tool body; errors come back to the assistant as text it can act on */
const run = async <T>(body: () => Promise<T>) => {
  try {
    return (await body()) as never;
  } catch (e) {
    return fail(e) as never;
  }
};

type At = z.infer<typeof atInput>;
const boundsOfCreated = (boxes: Box[]): Box => {
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  return {
    x: minX,
    y: minY,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - minX,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - minY,
  };
};
const rounded = (b: Box) => ({
  x: Math.round(b.x),
  y: Math.round(b.y),
  width: Math.round(b.width),
  height: Math.round(b.height),
});

/** The box of element `id` on a board; a shape's label stands for its shape. */
function boxById(live: El[], id: string): Box {
  const e = live.find((x) => x.id === id);
  if (!e) throw new HttpError(404, `no element ${id}`);
  const shown = e.type === "text" && e.containerId ? live.find((x) => x.id === e.containerId) : e;
  return boxOf((shown ?? e) as Record<string, unknown>);
}

/** where a width x height box goes: x/y as given, or the free spot `at` asks for */
function placeFor(
  live: El[],
  width: number,
  height: number,
  pos: { x?: number; y?: number; at?: At },
): { x: number; y: number } {
  if (pos.at)
    return findSpot(boxesOf(live as Record<string, unknown>[]), width, height, {
      near: boxById(live, pos.at.beside),
      side: pos.at.side,
      gap: pos.at.gap,
    });
  if (pos.x === undefined || pos.y === undefined)
    throw new HttpError(400, "give x and y, or at: { beside: <element id> }");
  return { x: pos.x, y: pos.y };
}

/** Build shape/text/arrow elements inside a single board state snapshot (reused by add_shapes & apply_board_ops). */
function buildShapesBatch(
  live: El[],
  input: z.infer<typeof shapeInput>[],
  opts: { at?: At; fitText?: boolean; snapGrid?: number; defaultLayer?: string },
) {
  const existing = new Map(live.map((e) => [e.id, e]));
  const grid = opts.snapGrid ?? 0;
  let shapes = input.map((s) => {
    let w = s.width;
    let h = s.height;
    if (opts.fitText && s.text && s.type !== "text" && s.type !== "arrow" && s.type !== "line") {
      const fit = analyzeTextFit(s.text, w ?? 160, h ?? 80, {
        fontSize: s.font_size ?? 20,
        font: s.font ?? "hand",
        isLabel: true,
      });
      w = Math.max(w ?? 160, fit.recommended_width);
      h = Math.max(h ?? 80, fit.recommended_height);
    }
    return { ...s, width: w, height: h };
  });

  if (opts.at) {
    const parts: Box[] = shapes.flatMap((s): Box[] => {
      if (s.points?.length) {
        const xs = s.points.map((p) => p[0]);
        const ys = s.points.map((p) => p[1]);
        return [
          {
            x: Math.min(...xs),
            y: Math.min(...ys),
            width: Math.max(...xs) - Math.min(...xs),
            height: Math.max(...ys) - Math.min(...ys),
          },
        ];
      }
      if (s.type === "arrow" || s.type === "line") return [];
      if (s.type === "text") {
        const m = measureText(s.text ?? "", s.font_size ?? 20, s.font ?? "hand");
        return [{ x: s.x ?? 0, y: s.y ?? 0, width: m.width, height: m.height }];
      }
      return [{ x: s.x ?? 0, y: s.y ?? 0, width: s.width ?? 160, height: s.height ?? 80 }];
    });
    const minX = Math.min(0, ...parts.map((b) => b.x));
    const minY = Math.min(0, ...parts.map((b) => b.y));
    const w = Math.max(1, ...parts.map((b) => b.x + b.width)) - minX;
    const h = Math.max(1, ...parts.map((b) => b.y + b.height)) - minY;
    const spot = placeFor(live, w, h, { at: opts.at });
    const dx = snap(spot.x - minX, grid);
    const dy = snap(spot.y - minY, grid);
    shapes = shapes.map((s) => ({
      ...s,
      x: s.x === undefined ? (s.points ? undefined : dx) : s.x + dx,
      y: s.y === undefined ? (s.points ? undefined : dy) : s.y + dy,
      points: s.points?.map(([px, py]) => [px + dx, py + dy] as [number, number]),
    }));
  }

  const byRef = new Map<string, El>();
  const added: El[] = [];
  const touched = new Map<string, El>();
  const created: ({ ref?: string; id: string; type: string; warning?: string } & Box)[] = [];
  const obstacles = boxesOf(live as Record<string, unknown>[]);

  const box = (id?: string, ref?: string) => {
    const found = (ref ? byRef.get(ref) : undefined) ?? (id ? existing.get(id) : undefined);
    if ((id || ref) && !found) throw new HttpError(400, `no element ${ref ? `ref ${ref}` : id}`);
    return found as unknown as
      | { id: string; x: number; y: number; width: number; height: number }
      | undefined;
  };

  for (const s of shapes) {
    const style = {
      strokeColor: s.stroke_color,
      backgroundColor: s.background_color,
      fillStyle: s.fill_style,
      strokeStyle: s.stroke_style,
      strokeWidth: s.stroke_width,
      roughness: s.roughness,
    };
    let made: El;
    let warning: string | undefined;
    const elLayer = s.layer ?? opts.defaultLayer;

    if (s.type === "arrow" || s.type === "line") {
      const from = box(s.from_id, s.from_ref);
      const to = box(s.to_id, s.to_ref);
      if ((from && !to) || (!from && to))
        throw new HttpError(400, "give both ends (from and to), or points");
      let routedPts = s.points;
      if (!routedPts && from && to && s.routing && s.routing !== "straight") {
        const otherBoxes = [
          ...obstacles,
          ...[...byRef.values()]
            .filter(
              (x) => x.id !== from.id && x.id !== to.id && x.type !== "arrow" && x.type !== "line",
            )
            .map((x) => boxOf(x as Record<string, unknown>)),
        ];
        routedPts = routeArrowPoints(from, to, s.routing, otherBoxes);
      }
      made = linear(s.type, {
        points: routedPts,
        from,
        to,
        style,
        // an elbow arrow only for an orthogonal route (linear checks); the editor keeps routing it
        elbowed: Boolean(s.routing && s.routing !== "straight"),
      }) as unknown as El;
      // text on an arrow: bound to it (moves with it), centred on the middle of its path
      if (s.type === "arrow" && s.text) {
        const pts = (made.points as [number, number][]) ?? [[0, 0]];
        const mid = pts[Math.floor((pts.length - 1) / 2)] ?? [0, 0];
        const next = pts[Math.floor((pts.length - 1) / 2) + 1] ?? mid;
        const t = text(s.text, 0, 0, {
          fontSize: s.font_size ?? 16,
          font: s.font,
          align: "center",
          containerId: made.id,
          color: s.stroke_color,
        }) as unknown as El;
        t.x = Number(made.x) + (mid[0] + next[0]) / 2 - Number(t.width) / 2;
        t.y = Number(made.y) + (mid[1] + next[1]) / 2 - Number(t.height) / 2;
        t.verticalAlign = "middle";
        made.boundElements = [
          ...((made.boundElements as unknown[]) ?? []),
          { id: t.id, type: "text" },
        ];
        added.push(withMeta(t, { layer: elLayer, owner: "ai" }));
      }
      if (from && to) {
        for (const b of [from, to]) {
          const target = b as unknown as El;
          const nextBound = [
            ...((target.boundElements as unknown[]) ?? []),
            { id: made.id, type: "arrow" },
          ];
          target.boundElements = nextBound;
          if (existing.has(target.id)) touched.set(target.id, target);
        }
      }
    } else if (s.type === "text") {
      if (!s.text) throw new HttpError(400, "a text element needs text");
      const tx = snap(s.x ?? 0, grid);
      const ty = snap(s.y ?? 0, grid);
      made = text(s.text, tx, ty, {
        fontSize: s.font_size,
        font: s.font,
        color: s.stroke_color,
      }) as unknown as El;
    } else {
      const sx = snap(s.x ?? 0, grid);
      const sy = snap(s.y ?? 0, grid);
      const sw = snap(s.width ?? 160, grid) || 160;
      const sh = snap(s.height ?? 80, grid) || 80;
      const shEl = shape(s.type, sx, sy, sw, sh, style);
      made = shEl as unknown as El;
      if (s.text) {
        const fit = analyzeTextFit(s.text, sw, sh, {
          fontSize: s.font_size ?? 20,
          font: s.font ?? "hand",
          isLabel: true,
        });
        if (fit.overflow || fit.cramped) warning = fit.reason;
        const lbl = label(shEl, s.text, s.font_size) as unknown as El;
        added.push(withMeta(lbl, { layer: elLayer, owner: "ai" }));
      }
    }
    if (s.link) made.link = s.link;
    if (s.frame_id) made.frameId = s.frame_id;
    made = withMeta(made, { layer: elLayer, owner: "ai" });
    added.push(made);
    if (s.ref) byRef.set(s.ref, made);
    created.push({
      ref: s.ref,
      id: made.id,
      type: s.type,
      ...rounded(boxOf(made as Record<string, unknown>)),
      ...(warning ? { warning } : {}),
    });
  }

  // a bound text must come after its container (Excalidraw's index invariant): shape labels
  // after shapes, arrows after shapes, arrow labels after arrows
  const arrowIds = new Set(added.filter((e) => e.type === "arrow").map((e) => e.id));
  const order = (e: El) =>
    e.type === "text" && e.containerId
      ? arrowIds.has(e.containerId as string)
        ? 3
        : 1
      : e.type === "arrow" || e.type === "line"
        ? 2
        : 0;
  added.sort((a, b) => order(a) - order(b));
  const changed = [...touched.values()].map((el) => bump(el, { boundElements: el.boundElements }));
  return { added, changed, created };
}

export function buildMcpServer(actor: Actor) {
  const db = getDb();
  const appUrl = getEnv().APP_URL;
  const server = new McpServer(
    { name: "sabbora", version: "1.0.0" },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    "whoami",
    {
      description:
        "Who this token acts as, whether it can change boards, and any folder/board scope limits.",
      inputSchema: {},
    },
    async () =>
      json({
        name: actor.user.name,
        email: actor.user.email,
        access: actor.scope,
        scoped: Boolean(
          actor.allowedSpaceIds?.length ||
            actor.allowedCollectionIds?.length ||
            actor.allowedSceneIds?.length,
        ),
        allowed_space_ids: actor.allowedSpaceIds ?? null,
        allowed_collection_ids: actor.allowedCollectionIds ?? null,
        allowed_scene_ids: actor.allowedSceneIds ?? null,
      }),
  );

  server.registerTool(
    "list_boards",
    {
      description:
        "Boards you can open, newest first, with full location (space_id, folder_id, folder_path, role). Filter by query, space_id, folder_id, or path.",
      inputSchema: {
        query: z.string().max(100).optional(),
        space_id: z.string().optional(),
        folder_id: z.string().optional(),
        path: z.string().max(500).optional(),
        include_subfolders: z.boolean().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, space_id, folder_id, path, include_subfolders, limit }) =>
      run(async () =>
        json(
          await listBoardsWithLocation(db, actor, {
            query,
            spaceId: space_id,
            folderId: folder_id,
            path,
            includeSubfolders: include_subfolders,
            limit,
          }),
        ),
      ),
  );

  server.registerTool(
    "create_board",
    {
      description:
        "Create a board in your personal space, a shared space, or a folder (by folder_id or folder_path like 'Projects/2026/Auth').",
      inputSchema: {
        title: z.string().min(1).max(200),
        folder_id: z.string().optional(),
        space_id: z.string().optional(),
        folder_path: z.string().max(500).optional(),
        create_missing_folders: z.boolean().optional().describe("default true"),
      },
    },
    async ({ title, folder_id, space_id, folder_path, create_missing_folders }) =>
      run(async () =>
        json(
          await createBoard(db, actor, title, folder_id, {
            spaceId: space_id,
            folderPath: folder_path,
            createMissingFolders: create_missing_folders,
          }),
        ),
      ),
  );

  server.registerTool(
    "get_board",
    {
      description:
        "What is on a board, where it lives (space, folder_path, rules), every element's box/text/label/Markdown/arrow ends, bounds, and free corners. Use detail: 'cad' for full segment lengths, angles, edge anchors, styles, layers, and text-fit diagnostics.",
      inputSchema: {
        board_id: z.string(),
        detail: z.enum(["summary", "standard", "cad"]).optional().describe("default standard"),
        layer: z.string().max(60).optional().describe("filter to one logical layer"),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(1000).optional(),
        area: z
          .object({
            x: z.number(),
            y: z.number(),
            width: z.number().positive(),
            height: z.number().positive(),
          })
          .optional()
          .describe("only elements touching this rectangle"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id, detail, layer, offset, limit, area }) =>
      run(async () => {
        const { scene, role } = await openBoard(db, actor, board_id);
        const location = await getBoardLocation(db, scene);
        const live = liveElements(scene);
        const labels = new Map<string, string>();
        for (const e of live)
          if (e.type === "text" && e.containerId)
            labels.set(e.containerId as string, e.text as string);
        let all = live.filter((e) => !(e.type === "text" && e.containerId));
        if (layer) all = all.filter((e) => (metaOf(e).layer ?? "default") === layer);
        if (area) all = all.filter((e) => inArea(boxOf(e as Record<string, unknown>), area));
        const start = offset ?? 0;
        const pageSize = limit ?? 500;
        const page = all.slice(start, start + pageSize);
        const mode: DetailLevel = detail ?? "standard";
        return json({
          id: scene.id,
          title: scene.title,
          your_role: role,
          url: boardLink(appUrl, scene.id),
          location,
          space: spaceOf(boxesOf(live as Record<string, unknown>[])),
          element_count: all.length,
          offset: start,
          returned: page.length,
          truncated: start + page.length < all.length,
          elements: page.map((e, idx) => describeElement(e, labels, mode, start + idx)),
        });
      }),
  );

  server.registerTool(
    "add_shapes",
    {
      description:
        "Draw shapes, text, arrows and lines atomically. Supports `fit_text` (expands shapes so labels fit comfortably), `snap_grid`, `routing` ('straight' | 'orthogonal' | 'avoid'), `layer`, `at`, and `dry_run`.",
      inputSchema: {
        board_id: z.string(),
        shapes: z.array(shapeInput).min(1).max(200),
        at: atInput.optional(),
        fit_text: z.boolean().optional(),
        snap_grid: z.number().min(1).max(100).optional(),
        layer: z.string().max(60).optional(),
        dry_run: z.boolean().optional(),
      },
    },
    async ({ board_id, shapes: input, at, fit_text, snap_grid, layer, dry_run }) =>
      run(async () =>
        json(
          await mutateBoard(
            db,
            actor,
            board_id,
            "add_shapes",
            async ({ live }) => {
              const built = buildShapesBatch(live, input, {
                at,
                fitText: fit_text,
                snapGrid: snap_grid,
                defaultLayer: layer,
              });
              const warnings = built.created
                .filter((c) => c.warning)
                .map((c) => ({ id: c.id, warning: c.warning }));
              return {
                added: built.added,
                changed: built.changed,
                result: {
                  dry_run: Boolean(dry_run),
                  created: built.created,
                  element_ids: built.added.map((e) => e.id),
                  group: rounded(boundsOfCreated(built.created)),
                  ...(warnings.length ? { warnings } : {}),
                },
              };
            },
            { dryRun: dry_run },
          ),
        ),
      ),
  );

  server.registerTool(
    "update_elements",
    {
      description:
        "Change elements: move, resize, recolor, retext, relink, or move between layers. Auto-recenters labels inside resized shapes, resizes text elements, reroutes bound arrows, and returns updated boxes + warnings.",
      inputSchema: {
        board_id: z.string(),
        updates: z
          .array(
            z.object({
              id: z.string(),
              x: z.number().optional(),
              y: z.number().optional(),
              width: z.number().positive().max(10_000).optional(),
              height: z.number().positive().max(10_000).optional(),
              text: z.string().max(5_000).optional(),
              markdown: z.string().max(100_000).optional(),
              stroke_color: color.optional(),
              background_color: color.optional(),
              layer: z.string().max(60).optional(),
              locked: z.boolean().optional(),
              fit_container: z.boolean().optional(),
              link: z.string().max(2000).nullable().optional(),
            }),
          )
          .min(1)
          .max(200),
        dry_run: z.boolean().optional(),
      },
    },
    async ({ board_id, updates, dry_run }) =>
      run(async () =>
        json(
          await mutateBoard(
            db,
            actor,
            board_id,
            "update_elements",
            async ({ live }) => {
              const liveMap = new Map(live.map((e) => [e.id, e]));
              const out = new Map<string, El>();
              const added: El[] = [];
              const movedOrResized = new Set<string>();
              const warnings: { id: string; warning: string }[] = [];
              const get = (id: string) => out.get(id) ?? liveMap.get(id);

              for (const u of updates) {
                const e = get(u.id);
                if (!e) throw new HttpError(404, `no element ${u.id}`);
                const patch: Record<string, unknown> = {};
                let nextW = u.width ?? ((e.width as number) || 0);
                let nextH = u.height ?? ((e.height as number) || 0);
                if (u.x !== undefined) patch.x = u.x;
                if (u.y !== undefined) patch.y = u.y;
                if (u.width !== undefined) patch.width = u.width;
                if (u.height !== undefined) patch.height = u.height;
                if (u.stroke_color) patch.strokeColor = u.stroke_color;
                if (u.background_color) patch.backgroundColor = u.background_color;
                if (u.locked !== undefined) patch.locked = u.locked;
                if (u.link !== undefined) patch.link = u.link;

                const cd = e.customData as
                  | {
                      kind?: string;
                      options?: Record<string, unknown>;
                      sabbora?: Record<string, unknown>;
                    }
                  | undefined;
                if (u.markdown !== undefined) {
                  if (cd?.kind !== "rich-block")
                    throw new HttpError(400, `${u.id} is not a Markdown block`);
                  patch.customData = { ...cd, source: u.markdown, pending: true };
                }
                if (u.width !== undefined && cd?.kind === "rich-block") {
                  patch.customData = {
                    ...((patch.customData as object) ?? cd),
                    options: { ...cd.options, width: u.width },
                    pending: true,
                  };
                }
                if (u.text !== undefined && e.type === "text") {
                  const m = measureText(u.text, (e.fontSize as number) ?? 20);
                  Object.assign(patch, {
                    text: u.text,
                    originalText: u.text,
                    width: u.width ?? m.width,
                    height: u.height ?? m.height,
                  });
                }
                if (
                  u.fit_container &&
                  e.type !== "text" &&
                  e.type !== "arrow" &&
                  e.type !== "line"
                ) {
                  const lblEl = live.find((t) => t.type === "text" && t.containerId === e.id);
                  const txt = u.text ?? (lblEl?.text as string | undefined);
                  if (txt) {
                    const fit = analyzeTextFit(txt, nextW, nextH, { isLabel: true });
                    nextW = Math.max(nextW, fit.recommended_width);
                    nextH = Math.max(nextH, fit.recommended_height);
                    patch.width = nextW;
                    patch.height = nextH;
                  }
                }

                let updatedEl = bump(e, patch);
                if (u.layer !== undefined) updatedEl = withMeta(updatedEl, { layer: u.layer });
                out.set(e.id, updatedEl);
                liveMap.set(e.id, updatedEl);

                if (
                  u.x !== undefined ||
                  u.y !== undefined ||
                  u.width !== undefined ||
                  u.height !== undefined ||
                  u.fit_container
                ) {
                  movedOrResized.add(e.id);
                }

                // Recenter/update bound label inside shapes
                const lbl = [...liveMap.values()].find(
                  (t) => t.type === "text" && t.containerId === e.id,
                );
                if (u.text !== undefined && e.type !== "text") {
                  const size = measureText(u.text, 20);
                  const nx =
                    (updatedEl.x as number) + ((updatedEl.width as number) - size.width) / 2;
                  const ny =
                    (updatedEl.y as number) + ((updatedEl.height as number) - size.height) / 2;
                  const fit = analyzeTextFit(
                    u.text,
                    updatedEl.width as number,
                    updatedEl.height as number,
                    { isLabel: true },
                  );
                  if (fit.overflow || fit.cramped)
                    warnings.push({ id: e.id, warning: fit.reason ?? "label cramped" });
                  if (lbl) {
                    const lUp = bump(lbl, {
                      text: u.text,
                      originalText: u.text,
                      x: nx,
                      y: ny,
                      width: size.width,
                      height: size.height,
                    });
                    out.set(lbl.id, lUp);
                    liveMap.set(lbl.id, lUp);
                  } else {
                    const sh = updatedEl as unknown as Parameters<typeof label>[0];
                    const t = withMeta(label(sh, u.text) as unknown as El, { owner: "ai" });
                    added.push(t);
                    out.set(e.id, sh as unknown as El);
                  }
                } else if (lbl && movedOrResized.has(e.id)) {
                  const lUp = bump(lbl, {
                    x:
                      (updatedEl.x as number) +
                      ((updatedEl.width as number) - (lbl.width as number)) / 2,
                    y:
                      (updatedEl.y as number) +
                      ((updatedEl.height as number) - (lbl.height as number)) / 2,
                  });
                  out.set(lbl.id, lUp);
                  liveMap.set(lbl.id, lUp);
                }
              }

              // Re-route every arrow bound to moved/resized elements
              const rerouted = movedOrResized.size
                ? rerouteBoundArrows([...liveMap.values()], movedOrResized).map((a) => bump(a, {}))
                : [];
              for (const a of rerouted) out.set(a.id, a);

              return {
                added,
                changed: [...out.values()],
                result: {
                  dry_run: Boolean(dry_run),
                  updated: updates.map((u) => u.id),
                  rerouted_arrows: rerouted.map((a) => a.id),
                  updated_boxes: Object.fromEntries(
                    updates.map((u) => [
                      u.id,
                      rounded(
                        boxOf((out.get(u.id) ?? liveMap.get(u.id)) as Record<string, unknown>),
                      ),
                    ]),
                  ),
                  ...(warnings.length ? { warnings } : {}),
                },
              };
            },
            { dryRun: dry_run },
          ),
        ),
      ),
  );

  server.registerTool(
    "delete_elements",
    {
      description: "Delete elements (their labels go with them).",
      inputSchema: { board_id: z.string(), ids: z.array(z.string()).min(1).max(500) },
      annotations: { destructiveHint: true },
    },
    async ({ board_id, ids }) =>
      run(async () =>
        json(
          await mutateBoard(db, actor, board_id, "delete_elements", async ({ live }) => {
            const gone = new Set(ids);
            for (const e of live)
              if (e.containerId && gone.has(e.containerId as string)) gone.add(e.id);
            const changed = live
              .filter((e) => gone.has(e.id))
              .map((e) => bump(e, { isDeleted: true }));
            return { changed, result: { deleted: changed.map((e) => e.id) } };
          }),
        ),
      ),
  );

  /** Atomic multi-operation batch: one queue slot, one DB transaction, one realtime broadcast. */
  server.registerTool(
    "apply_board_ops",
    {
      description:
        "Execute multiple shapes, updates, deletes, and Markdown blocks in ONE atomic transaction with optional checkpoint & dry_run preview (zero flicker, fastest for heavy AI workflows).",
      inputSchema: {
        board_id: z.string(),
        checkpoint_label: z
          .string()
          .max(200)
          .optional()
          .describe("save a rollback checkpoint first"),
        dry_run: z.boolean().optional(),
        snap_grid: z.number().min(1).max(100).optional(),
        fit_text: z.boolean().optional(),
        layer: z.string().max(60).optional(),
        shapes: z.array(shapeInput).max(200).optional(),
        markdown_blocks: z
          .array(
            z.object({
              markdown: z.string().min(1).max(100_000),
              x: z.number().optional(),
              y: z.number().optional(),
              at: atInput.optional(),
              width: z.number().min(240).max(1600).optional(),
              look: z.enum(["hand-drawn", "clean"]).optional(),
              dir: z.enum(["auto", "ltr", "rtl"]).optional(),
              layer: z.string().max(60).optional(),
            }),
          )
          .max(40)
          .optional(),
        delete_ids: z.array(z.string()).max(200).optional(),
      },
    },
    async (a) =>
      run(async () =>
        json(
          await mutateBoard(
            db,
            actor,
            a.board_id,
            "apply_board_ops",
            async ({ live }) => {
              const added: El[] = [];
              const changed: El[] = [];
              const createdSummary: Record<string, unknown>[] = [];
              let working = [...live];

              if (a.delete_ids?.length) {
                const gone = new Set(a.delete_ids);
                for (const e of working)
                  if (e.containerId && gone.has(e.containerId as string)) gone.add(e.id);
                const dels = working
                  .filter((e) => gone.has(e.id))
                  .map((e) => bump(e, { isDeleted: true }));
                changed.push(...dels);
                working = working.filter((e) => !gone.has(e.id));
              }
              if (a.shapes?.length) {
                const built = buildShapesBatch(working, a.shapes, {
                  fitText: a.fit_text,
                  snapGrid: a.snap_grid,
                  defaultLayer: a.layer,
                });
                added.push(...built.added);
                changed.push(...built.changed);
                working.push(...built.added);
                createdSummary.push(...built.created);
              }
              if (a.markdown_blocks?.length) {
                for (const m of a.markdown_blocks) {
                  const w = m.width ?? smartMarkdownWidth(m.markdown, 20, m.look ?? "hand-drawn");
                  const draft = markdownBlock(m.markdown, 0, 0, {
                    width: w,
                    look: m.look,
                    dir: m.dir,
                  });
                  const spot =
                    m.at || (m.x !== undefined && m.y !== undefined)
                      ? placeFor(working, draft.width, draft.height, m)
                      : findSpot(
                          boxesOf(working as Record<string, unknown>[]),
                          draft.width,
                          draft.height,
                        );
                  const block = withMeta({ ...draft, x: spot.x, y: spot.y } as unknown as El, {
                    layer: m.layer ?? a.layer,
                    owner: "ai",
                  });
                  added.push(block);
                  working.push(block);
                  createdSummary.push({
                    id: block.id,
                    type: "markdown",
                    ...rounded({ x: spot.x, y: spot.y, width: draft.width, height: draft.height }),
                  });
                }
              }
              const auditReport = a.dry_run ? inspectLayout(working) : undefined;
              return {
                added,
                changed,
                checkpointLabel: a.checkpoint_label,
                result: {
                  dry_run: Boolean(a.dry_run),
                  created: createdSummary,
                  deleted_count: a.delete_ids?.length ?? 0,
                  ...(auditReport ? { layout_preview: auditReport } : {}),
                },
              };
            },
            { dryRun: a.dry_run },
          ),
        ),
      ),
  );

  /** a Markdown block at x/y or beside something; answers with its (estimated) box */
  const addBlock = async (
    boardId: string,
    md: string,
    o: {
      x?: number;
      y?: number;
      at?: At;
      look?: "hand-drawn" | "clean";
      dir?: "auto" | "ltr" | "rtl";
      smart_width?: boolean;
      layer?: string;
      dry_run?: boolean;
    },
    width: number | undefined,
  ) =>
    mutateBoard(
      db,
      actor,
      boardId,
      "add_markdown",
      async ({ live }) => {
        const chosenWidth =
          width ??
          (o.smart_width !== false ? smartMarkdownWidth(md, 20, o.look ?? "hand-drawn") : 560);
        const draft = markdownBlock(md, 0, 0, { width: chosenWidth, look: o.look, dir: o.dir });
        const spot = placeFor(live, draft.width, draft.height, o);
        const block = withMeta({ ...draft, x: spot.x, y: spot.y } as unknown as El, {
          layer: o.layer,
          owner: "ai",
        });
        return {
          added: [block],
          result: {
            dry_run: Boolean(o.dry_run),
            id: block.id,
            ...rounded({ x: spot.x, y: spot.y, width: draft.width, height: draft.height }),
            note: "height is calculated with Arabic/table/code-aware metrics; the browser replaces it with exact SVG height on open",
          },
        };
      },
      { dryRun: o.dry_run },
    );

  const markdownInput = {
    board_id: z.string(),
    x: z.number().optional().describe("left edge; or use at"),
    y: z.number().optional().describe("top edge; or use at"),
    at: atInput.optional(),
    width: z
      .number()
      .min(240)
      .max(1600)
      .optional()
      .describe("layout width in px (auto smart_width when omitted)"),
    smart_width: z.boolean().optional().describe("default true when width is omitted"),
    look: z.enum(["hand-drawn", "clean"]).optional(),
    dir: z
      .enum(["auto", "ltr", "rtl"])
      .optional()
      .describe("text direction; code stays left-to-right"),
    layer: z.string().max(60).optional(),
    dry_run: z.boolean().optional(),
  };

  server.registerTool(
    "add_markdown",
    {
      description:
        "Add a Markdown block: GitHub Markdown with tables, task lists, alerts (> [!NOTE]), math ($x^2$), code, and diagrams in ```mermaid, ```plantuml, ```d2, ```dot, ```c4plantuml, or ```erd fences.",
      inputSchema: { ...markdownInput, markdown: z.string().min(1).max(100_000) },
    },
    async (a) => run(async () => json(await addBlock(a.board_id, a.markdown, a, a.width))),
  );

  server.registerTool(
    "add_diagram",
    {
      description: "Add a Mermaid, PlantUML, D2, Graphviz DOT, C4 PlantUML, or ERD diagram block.",
      inputSchema: {
        ...markdownInput,
        kind: z.enum(["mermaid", "plantuml", "d2", "dot", "graphviz", "c4plantuml", "erd"]),
        source: z.string().min(1).max(100_000),
      },
    },
    async (a) =>
      run(async () => {
        const md = `\`\`\`${a.kind}\n${a.source.trim()}\n\`\`\``;
        return json(await addBlock(a.board_id, md, a, a.width ?? 720));
      }),
  );

  server.registerTool(
    "upload_image",
    {
      description:
        "Upload a picture or SVG (PNG, JPEG, GIF, WebP, AVIF, SVG; 10 MB max) as base64. `mime_type` is auto-detected from bytes if omitted. For raw SVG XML without base64, prefer `add_svg`.",
      inputSchema: {
        board_id: z.string(),
        data_base64: z
          .string()
          .min(8)
          .describe("the file's bytes in base64 (a data: URL works too)"),
        mime_type: z
          .enum([
            "image/png",
            "image/jpeg",
            "image/gif",
            "image/webp",
            "image/avif",
            "image/svg+xml",
          ])
          .optional(),
        x: z.number().optional().describe("left edge when placed; or use at"),
        y: z.number().optional().describe("top edge when placed; or use at"),
        at: atInput.optional(),
        width: z.number().positive().max(4000).optional(),
        height: z.number().positive().max(4000).optional(),
        place: z
          .boolean()
          .optional()
          .describe("default true; false only uploads it, for use in Markdown"),
        name: z.string().max(100).optional().describe("alt text for the Markdown"),
        link: z.string().max(2000).optional(),
        layer: z.string().max(60).optional(),
      },
    },
    async (a) =>
      run(async () => {
        const raw = a.data_base64.replace(/^data:[^,]*,/, "");
        const bytes = new Uint8Array(Buffer.from(raw, "base64"));
        const stored = await storeImage(db, actor, a.board_id, bytes, a.mime_type);
        const path = `/api/scenes/${a.board_id}/files/${stored.fileId}`;
        const markdown = imageMarkdown(a.name ?? "image", path);
        if (a.place === false) {
          return json({
            file_id: stored.fileId,
            mime_type: stored.mimeType,
            path,
            markdown,
            deduplicated: stored.deduplicated,
            ...(stored.warnings.length ? { warnings: stored.warnings } : {}),
          });
        }
        if (!a.at && (a.x === undefined || a.y === undefined))
          throw new HttpError(
            400,
            "x and y (or at) are needed to place the image, or pass place: false",
          );
        const ratio = stored.rawSize.width / Math.max(1, stored.rawSize.height);
        const w = a.width ?? (a.height ? Math.round(a.height * ratio) : stored.size.width);
        const h = a.height ?? Math.round(w / ratio);
        return json(
          await mutateBoard(db, actor, a.board_id, "upload_image", async ({ live }) => {
            const spot = placeFor(live, w, h, a);
            const img = withMeta(image(stored.fileId, spot.x, spot.y, w, h) as unknown as El, {
              layer: a.layer,
              owner: "ai",
            });
            if (a.link) img.link = a.link;
            return {
              added: [img],
              result: {
                id: img.id,
                file_id: stored.fileId,
                ...rounded({ ...spot, width: w, height: h }),
                path,
                markdown,
                deduplicated: stored.deduplicated,
                ...(stored.warnings.length ? { warnings: stored.warnings } : {}),
              },
            };
          }),
        );
      }),
  );

  server.registerTool(
    "add_explanation",
    {
      description:
        "Explain an element on the board: a Markdown block in the nearest free spot beside it, with a dashed arrow from the explanation to the element (one atomic write).",
      inputSchema: {
        board_id: z.string(),
        element_id: z.string().describe("what is being explained"),
        markdown: z.string().min(1).max(20_000),
        side: z.enum(["right", "left", "below", "above"]).optional().describe("default right"),
        width: z.number().min(200).max(1200).optional().describe("default 380"),
        look: z.enum(["hand-drawn", "clean"]).optional(),
        dir: z.enum(["auto", "ltr", "rtl"]).optional(),
        arrow: z.boolean().optional().describe("default true"),
        color: color.optional().describe("arrow color, default gray"),
        layer: z.string().max(60).optional(),
      },
    },
    async (a) =>
      run(async () =>
        json(
          await mutateBoard(db, actor, a.board_id, "add_explanation", async ({ live }) => {
            const targetBox = boxById(live, a.element_id);
            const target = live.find((e) => e.id === a.element_id) as El;
            const owner = (
              target.type === "text" && target.containerId
                ? live.find((e) => e.id === target.containerId)
                : target
            ) as El;
            const draft = markdownBlock(a.markdown, 0, 0, {
              width: a.width ?? 380,
              look: a.look,
              dir: a.dir,
            });
            const spot = findSpot(
              boxesOf(live as Record<string, unknown>[]),
              draft.width,
              draft.height,
              {
                near: targetBox,
                side: a.side,
                gap: 72,
              },
            );
            const block = withMeta({ ...draft, x: spot.x, y: spot.y } as unknown as El, {
              layer: a.layer ?? "annotations",
              owner: "ai",
            });
            const added: El[] = [block];
            const changed: El[] = [];
            let arrowId: string | undefined;
            if (a.arrow !== false) {
              const arrow = withMeta(
                linear("arrow", {
                  from: block as unknown as Box & { id: string },
                  to: { id: owner.id, ...targetBox },
                  style: { strokeStyle: "dashed", strokeColor: a.color ?? "#868e96", roughness: 0 },
                }) as unknown as El,
                { layer: a.layer ?? "annotations", owner: "ai" },
              );
              block.boundElements = [{ id: arrow.id, type: "arrow" }];
              added.push(arrow);
              arrowId = arrow.id;
              changed.push(
                bump(owner, {
                  boundElements: [
                    ...((owner.boundElements as unknown[]) ?? []),
                    { id: arrow.id, type: "arrow" },
                  ],
                }),
              );
            }
            return {
              added,
              changed,
              result: {
                id: block.id,
                ...(arrowId ? { arrow_id: arrowId } : {}),
                ...rounded({ ...spot, width: draft.width, height: draft.height }),
                note: "height is estimated until opened in a browser",
              },
            };
          }),
        ),
      ),
  );

  server.registerTool(
    "add_note",
    {
      description:
        "Add a note beside the board (Markdown), optionally linked to elements. Colors: red Critical, orange High, yellow Warning, violet Important, blue Info, teal Tip, green Done, gray Low.",
      inputSchema: {
        board_id: z.string(),
        markdown: z.string().min(1).max(20_000),
        element_ids: z.array(z.string()).max(50).optional(),
        color: noteColorSchema.optional(),
        labels: z.array(z.string().max(40)).max(10).optional(),
      },
    },
    async (a) =>
      run(async () => {
        const id = await addNote(db, actor, a.board_id, {
          body: a.markdown,
          elementIds: a.element_ids ?? [],
          color: a.color ?? null,
          labels: a.labels ?? [],
        });
        return json({ id });
      }),
  );

  server.registerTool(
    "get_link",
    {
      description:
        "The link to a board, or to one element on it (opens the board on that element).",
      inputSchema: { board_id: z.string(), element_id: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id, element_id }) =>
      run(async () => {
        await openBoard(db, actor, board_id);
        return json({ url: boardLink(appUrl, board_id, element_id) });
      }),
  );

  server.registerTool(
    "get_board_image",
    {
      description:
        "A picture of the board: the PNG last saved from a browser, or an SVG schematic the server drew after changes made without one.",
      inputSchema: { board_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id }) =>
      run(async () => {
        const pic = await boardThumbnail(db, actor, board_id);
        if (!pic) return json({ note: "no picture yet: open the board in a browser once" });
        const { scene } = await openBoard(db, actor, board_id);
        const space = spaceOf(boxesOf(liveElements(scene) as Record<string, unknown>[]));
        if (pic.type === "svg") {
          // a schematic rendered on the server after a change made without a browser
          const svg = new TextDecoder().decode(pic.bytes);
          return json({
            shows:
              "a schematic SVG of the whole board, rendered on the server after its last change",
            board_bounds_now: space.bounds,
            svg: svg.length > 60_000 ? `${svg.slice(0, 60_000)}…(cut)` : svg,
            tip: "get_board(detail='cad') and inspect_layout give exact boxes; the editor's sharper picture replaces this once the board is opened in a browser",
          });
        }
        return {
          content: [
            {
              type: "image" as const,
              data: Buffer.from(pic.bytes).toString("base64"),
              mimeType: "image/png",
            },
            {
              type: "text" as const,
              text: JSON.stringify({
                shows: "the whole board scaled to fit the picture, as last saved from a browser",
                board_bounds_now: space.bounds,
                tip: "map a spot in the picture to the board with these bounds; get_board(detail='cad') and inspect_layout give exact boxes",
              }),
            },
          ],
        };
      }),
  );

  // Register workspace, CAD, SVG/image asset, layer, template, checkpoint & Markdown I/O tools
  registerExtraMcpTools(server, db, actor, appUrl);
  registerLibraryMcpTools(server, db, actor);
  registerCollabMcpTools(server, db, actor);
  registerDocMcpTools(server, db, actor, appUrl);

  // Prompts: ready workflows ("skills") a client can offer
  const prompt = (txt: string) => ({
    messages: [{ role: "user" as const, content: { type: "text" as const, text: txt } }],
  });

  server.registerPrompt(
    "explain_with_drawings",
    {
      title: "Explain a topic on a board, drawing beside each point",
      description: "Build an explanation where every idea has its drawing next to it.",
      argsSchema: {
        topic: z.string().describe("what to explain"),
        board_id: z.string().optional().describe("an existing board; empty = make a new one"),
      },
    },
    ({ topic, board_id }) =>
      prompt(`Explain "${topic}" on a Sabbora board, with a drawing beside every point.

1. ${board_id ? `Read board ${board_id} with get_board(detail='standard'): note location.folder_rules, space.bounds, and space.free.` : "Check get_workspace_tree first, pick or create_folder, then create_board."}
2. Plan 3-6 points, each one idea. Lay them out as rows top to bottom.
3. Prefer measure_markdown before placing wide tables/code, and fit_text: true on shapes.
4. Use add_explanation beside the main element of each drawing.
5. Finish with inspect_layout to verify zero overlaps or cramped Arabic/English text, then get_link.`),
  );

  server.registerPrompt(
    "draw_architecture",
    {
      title: "Draw a system architecture",
      description: "Services, data stores and flows as editable boxes and arrows, with notes.",
      argsSchema: {
        system: z.string().describe("the system, its parts and how they talk"),
        board_id: z.string().optional(),
      },
    },
    ({ system, board_id }) =>
      prompt(`Draw the architecture of: ${system}

1. ${board_id ? `get_board ${board_id}; check folder_rules and start at space.free.right.` : "Check get_workspace_tree, place inside an Architecture folder (create_folder if needed), then create_board."}
2. Group parts in layers left to right: clients | edge | services | data stores | external systems.
3. Icons: for every well-known part (Kubernetes, RabbitMQ/Kafka, PostgreSQL/Redis, React, cloud
   services) find a picture in this order: list_library → search_library_catalog + install_library →
   search_icons + place_icons (official logo). Same size for all (≈96 px), a caption each with its
   role, at: beside for neighbours. Connect their anchor_id with add_shapes arrows (from_id/to_id,
   labelled with what flows). Only fall back to a plain labelled shape when nothing fits.
4. Draw the rest (and layer frames/titles) with one apply_board_ops / add_shapes call with fit_text: true,
   snap_grid: 20, routing: "orthogonal", and refs (from_ref/to_ref).
5. Add add_explanation per non-obvious part and a Mermaid/PlantUML/D2 diagram for the key flow.
6. Run inspect_layout to ensure no overlaps or crossing arrows, then get_link.`),
  );

  server.registerPrompt(
    "draw_with_icons",
    {
      title: "Draw a diagram with real icons and logos",
      description:
        "A system or flow drawn with library items and official logos, connected with labelled arrows.",
      argsSchema: {
        subject: z
          .string()
          .describe("what to draw, e.g. a k8s app: frontend, backend, rabbitmq, database"),
        board_id: z.string().optional(),
      },
    },
    ({ subject, board_id }) =>
      prompt(`Draw: ${subject}

1. Plan: list the parts and group them in layers/columns (left to right is the flow).
   Columns 360 px apart, rows 200 px apart, every icon about 96 px high.
2. ${board_id ? `get_board ${board_id}: start at space.free.right (or below).` : "create_board with a short title (check get_workspace_tree for a fitting folder first)."}
3. For each part find a picture, in this order:
   a. list_library with its name (e.g. "kubernetes"): use an item only if its name matches.
   b. search_library_catalog, then install_library the library whose item_names contain it.
   c. search_icons (e.g. "rabbitmq", "postgresql"): take the first colored hit (logos:/devicon:).
   d. none fits: a rounded rectangle with the name.
4. Place them: place_library_items for library items (width ≈ 96-140), place_icons for logos
   (size 96). Give every one a label with its role ("orders · RabbitMQ StatefulSet") and a ref,
   and use at: { beside: <ref>, side: "right" } so columns line up without overlaps.
5. Add the frame/container (e.g. the cluster or namespace: a dashed rectangle around everything,
   with a title text and the platform logo in its corner) and one title text per column.
6. Connect: one add_shapes call with arrows from_id/to_id = the anchor_id answers, each with a
   short text saying what flows (HTTP, publish, consume, SQL). routing: "avoid" for arrows that
   would cross another part.
7. get_board_image to look at it; fix overlaps (update_elements) and finish with get_link.
Say in your answer which pictures came from the library, which were downloaded logos, and which
are plain shapes.`),
  );

  server.registerPrompt(
    "review_board",
    {
      title: "Review a board and leave notes",
      description: "Read a board, run layout audit, then add notes linked to what needs attention.",
      argsSchema: {
        board_id: z.string(),
        focus: z.string().optional().describe("what to look for"),
      },
    },
    ({ board_id, focus }) =>
      prompt(`Review board ${board_id}${focus ? ` with a focus on: ${focus}` : ""}.

1. get_board(detail='cad'), inspect_layout, and get_board_image if helpful.
2. For each finding, add_note linked to the elements it is about (element_ids), with color levels: red Critical, orange High, yellow Warning, blue Info, teal Tip.
3. Don't move or change the drawing unless asked. Finish with a concise summary.`),
  );

  server.registerPrompt(
    "answer_comments",
    {
      title: "Answer the open comments on a board",
      description: "Read the open review threads, answer each one, fix what is asked when allowed.",
      argsSchema: { board_id: z.string() },
    },
    ({ board_id }) =>
      prompt(`Answer the open comments on board ${board_id}.

1. list_comments, then get_board(detail='cad') to see the elements each thread points at.
2. For each thread: reply_comment with a short, concrete answer. If it asks for a change you can make (and you may edit), make it, then say what you changed.
3. resolve_comment only threads whose question is fully answered; leave the rest open.
4. Finish with a summary: answered, changed, still open.`),
  );

  server.registerPrompt(
    "make_presentation",
    {
      title: "Turn a board into a presentation",
      description: "Group a board into frames (slides) in a sensible order, ready to present.",
      argsSchema: {
        board_id: z.string(),
        story: z.string().optional().describe("what the talk should tell, in order"),
      },
    },
    ({ board_id, story }) =>
      prompt(`Make a presentation from board ${board_id}${story ? `, telling: ${story}` : ""}.

1. get_board(detail='cad') and list_slides to see what is there and which frames exist.
2. Plan 3-8 slides: a title slide, then one idea per slide. Each slide is a 16:9 frame (e.g. 1600x900) made with create_frame around the elements it shows; add short titles with add_shapes text where needed. Keep frames apart (no overlap).
3. reorder_slides in talk order and name frames clearly ("1 · Overview").
4. Tell the user to open the Presentation tab and press Present (arrows to move, Esc to leave).`),
  );

  server.registerPrompt(
    "write_technical_book",
    {
      title: "Write a technical book with chapters and live diagrams",
      description:
        "Create a Book Mode folder with flowing Markdown Docs and linked Excalidraw architecture boards embedded inside each chapter.",
      argsSchema: {
        topic: z.string().describe("book topic, e.g. BFF, PKCE, Keycloak & Envoy"),
        folder_path: z.string().optional().describe("nested folder path for the book"),
        language: z
          .string()
          .optional()
          .describe("e.g. Egyptian Arabic with English technical terms"),
      },
    },
    ({ topic, folder_path, language }) =>
      prompt(`Write a structured technical book about: ${topic}${language ? ` (in ${language})` : ""}.

1. Create/reuse the folder via create_folder (${folder_path ? `"${folder_path}"` : "choose a clean path"}).
2. Design 4-8 ordered chapters building concepts chronologically with zero forward references.
3. For each chapter:
   - Use create_doc for rich flowing prose (never cram long book prose into canvas SVG boxes!).
   - Set Obsidian properties ({ status: "accepted", tags: [...], service: "..." }).
   - Create a linked Excalidraw board via create_board for the chapter's key diagram (simple clean diagrams, bound arrows, zero overlap).
   - Call embed_board_in_doc to embed ![[board:<id>]] cleanly under the relevant heading.
4. Finish with reorder_book_chapters so the folder opens straight in Book Mode, and return the book_url.`),
  );

  return server;
}

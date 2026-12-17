// The Sabbora MCP server (ADR 0034): tools an AI assistant uses to find boards, draw, write
// Markdown with Mermaid and PlantUML, upload pictures, and leave notes, as the token's user.
import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { imageMarkdown } from "@sabbora/rich-blocks/images";
import { z } from "zod";
import { boardLink } from "../board-links.ts";
import { getDb } from "../db.ts";
import { getEnv } from "../env.ts";
import { HttpError } from "../http.ts";
import { searchBoards } from "../link-targets.ts";
import { noteColorSchema } from "../note-style.ts";
import {
  type Actor,
  addElements,
  addNote,
  boardThumbnail,
  createBoard,
  liveElements,
  openBoard,
  storeImage,
  writeElements,
} from "./board-ops.ts";
import { bump, type El, image, label, linear, markdownBlock, shape, text } from "./elements.ts";

const INSTRUCTIONS = `Sabbora is a whiteboard (Excalidraw) with Markdown blocks.
- Coordinates are scene pixels: x grows to the right, y grows down. Leave ~40px between things.
- Call get_board first to see what is there and where; place new things in free space.
- Markdown blocks take GitHub Markdown. Diagrams go in fences: \`\`\`mermaid … \`\`\` or \`\`\`plantuml … \`\`\`.
  A block shows as a picture once someone has the board open in a browser.
- Use add_shapes for boxes and arrows people will move and edit; use Markdown or a diagram for text-heavy content.
- Link to a board as /s/<board_id>, to an object as /s/<board_id>?el=<element_id>.`;

const color = z
  .string()
  .regex(/^(#[0-9a-fA-F]{3,8}|transparent)$/)
  .describe("CSS hex color like #1e1e1e, or transparent");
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
    .describe("the text of a text element, or a label inside a shape"),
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

/** a compact view of an element for the assistant */
function describe(e: El, labels: Map<string, string>) {
  const cd = e.customData as { kind?: string; source?: string; pending?: boolean } | undefined;
  const out: Record<string, unknown> = {
    id: e.id,
    type: cd?.kind === "rich-block" ? "markdown" : e.type,
    x: Math.round(e.x as number),
    y: Math.round(e.y as number),
    width: Math.round(e.width as number),
    height: Math.round(e.height as number),
  };
  if (e.type === "text") out.text = e.text;
  if (labels.has(e.id)) out.label = labels.get(e.id);
  if (cd?.kind === "rich-block") {
    out.markdown = cd.source;
    if (cd.pending) out.rendering = "waits for the board to be opened in a browser";
  }
  if (e.type === "arrow" || e.type === "line") {
    out.from = (e.startBinding as { elementId?: string } | null)?.elementId;
    out.to = (e.endBinding as { elementId?: string } | null)?.elementId;
  }
  if (e.strokeColor && e.strokeColor !== "#1e1e1e") out.stroke_color = e.strokeColor;
  if (e.backgroundColor && e.backgroundColor !== "transparent")
    out.background_color = e.backgroundColor;
  if (e.link) out.link = e.link;
  return out;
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
    { description: "Who this token acts as, and whether it can change boards.", inputSchema: {} },
    async () => json({ name: actor.user.name, email: actor.user.email, access: actor.scope }),
  );

  server.registerTool(
    "list_boards",
    {
      description: "Boards you can open, newest first. Filter by words in the title.",
      inputSchema: { query: z.string().max(100).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ query }) =>
      run(async () => {
        const boards = await searchBoards(db, actor.user, query ?? "", 50);
        return json(
          boards.map((b) => ({
            id: b.id,
            title: b.label,
            space: b.detail,
            url: boardLink(appUrl, b.id),
          })),
        );
      }),
  );

  server.registerTool(
    "create_board",
    {
      description: "Create a board in your personal space, or in a folder you can edit.",
      inputSchema: { title: z.string().min(1).max(200), folder_id: z.string().optional() },
    },
    async ({ title, folder_id }) =>
      run(async () => json(await createBoard(db, actor, title, folder_id))),
  );

  server.registerTool(
    "get_board",
    {
      description:
        "What is on a board: every element with its id, type, position, size, text, label, Markdown and arrow ends. Read it before you add or change things.",
      inputSchema: { board_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id }) =>
      run(async () => {
        const { scene, role } = await openBoard(db, actor, board_id);
        const live = liveElements(scene);
        const labels = new Map<string, string>();
        for (const e of live)
          if (e.type === "text" && e.containerId)
            labels.set(e.containerId as string, e.text as string);
        const shown = live.filter((e) => !(e.type === "text" && e.containerId));
        return json({
          id: scene.id,
          title: scene.title,
          your_role: role,
          url: boardLink(appUrl, scene.id),
          element_count: shown.length,
          elements: shown.slice(0, 1000).map((e) => describe(e, labels)),
        });
      }),
  );

  server.registerTool(
    "add_shapes",
    {
      description:
        "Draw shapes, text, arrows and lines. A shape with `text` gets a centered label. Arrows connect elements with from_id/to_id (existing) or from_ref/to_ref (made in this call), and stay attached when they move.",
      inputSchema: { board_id: z.string(), shapes: z.array(shapeInput).min(1).max(200) },
    },
    async ({ board_id, shapes }) =>
      run(async () => {
        const { scene } = await openBoard(db, actor, board_id, "edit");
        const existing = new Map(liveElements(scene).map((e) => [e.id, e]));
        const byRef = new Map<string, El>();
        const out: El[] = [];
        const touched = new Set<string>(); // existing elements that gained an arrow
        const created: { ref?: string; id: string; type: string }[] = [];
        const box = (id?: string, ref?: string) => {
          const found = (ref ? byRef.get(ref) : undefined) ?? (id ? existing.get(id) : undefined);
          if ((id || ref) && !found)
            throw new HttpError(400, `no element ${ref ? `ref ${ref}` : id}`);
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
          if (s.type === "arrow" || s.type === "line") {
            const from = box(s.from_id, s.from_ref);
            const to = box(s.to_id, s.to_ref);
            if ((from && !to) || (!from && to))
              throw new HttpError(400, "give both ends (from and to), or points");
            made = linear(s.type, { points: s.points, from, to, style }) as unknown as El;
            if (from && to)
              for (const b of [from, to]) {
                const target = b as unknown as El;
                target.boundElements = [
                  ...((target.boundElements as unknown[]) ?? []),
                  { id: made.id, type: "arrow" },
                ];
                if (existing.has(target.id)) touched.add(target.id);
              }
          } else if (s.type === "text") {
            if (!s.text) throw new HttpError(400, "a text element needs text");
            made = text(s.text, s.x ?? 0, s.y ?? 0, {
              fontSize: s.font_size,
              font: s.font,
              color: s.stroke_color,
            }) as unknown as El;
          } else {
            const sh = shape(s.type, s.x ?? 0, s.y ?? 0, s.width ?? 160, s.height ?? 80, style);
            made = sh as unknown as El;
            if (s.text) out.push(label(sh, s.text, s.font_size) as unknown as El);
          }
          if (s.link) made.link = s.link;
          out.push(made);
          if (s.ref) byRef.set(s.ref, made);
          created.push({ ref: s.ref, id: made.id, type: s.type });
        }
        // shapes before their labels and arrows, so the labels sit on top
        const order = (e: El) =>
          e.type === "text" && e.containerId ? 1 : e.type === "arrow" || e.type === "line" ? 2 : 0;
        const fresh = out.filter((e) => !existing.has(e.id)).sort((a, b) => order(a) - order(b));
        const placed = await addElements(db, actor, board_id, fresh);
        const changed = [...touched].map((id) => bump(existing.get(id) as El, {}));
        if (changed.length) await writeElements(db, actor, board_id, changed);
        return json({ created, element_ids: placed.map((e) => e.id) });
      }),
  );

  server.registerTool(
    "update_elements",
    {
      description:
        "Change elements: move, resize, recolor, retext, relink. For a shape, `text` changes its label. For a Markdown block, `markdown` changes its source.",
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
              link: z.string().max(2000).nullable().optional(),
            }),
          )
          .min(1)
          .max(200),
      },
    },
    async ({ board_id, updates }) =>
      run(async () => {
        const { scene } = await openBoard(db, actor, board_id, "edit");
        const live = new Map(liveElements(scene).map((e) => [e.id, e]));
        const out = new Map<string, El>();
        const get = (id: string) => out.get(id) ?? live.get(id);
        for (const u of updates) {
          const e = get(u.id);
          if (!e) throw new HttpError(404, `no element ${u.id}`);
          const patch: Record<string, unknown> = {};
          if (u.x !== undefined) patch.x = u.x;
          if (u.y !== undefined) patch.y = u.y;
          if (u.width !== undefined) patch.width = u.width;
          if (u.height !== undefined) patch.height = u.height;
          if (u.stroke_color) patch.strokeColor = u.stroke_color;
          if (u.background_color) patch.backgroundColor = u.background_color;
          if (u.link !== undefined) patch.link = u.link;
          const cd = e.customData as
            | { kind?: string; options?: Record<string, unknown> }
            | undefined;
          if (u.markdown !== undefined) {
            if (cd?.kind !== "rich-block")
              throw new HttpError(400, `${u.id} is not a Markdown block`);
            patch.customData = { ...cd, source: u.markdown, pending: true };
          }
          if (u.width !== undefined && cd?.kind === "rich-block")
            patch.customData = {
              ...((patch.customData as object) ?? cd),
              options: { ...cd.options, width: u.width },
              pending: true,
            };
          if (u.text !== undefined && e.type === "text")
            Object.assign(patch, { text: u.text, originalText: u.text });
          out.set(e.id, bump(e, patch));
          // a shape's label follows it: new text, and the same move
          const lbl = [...live.values()].find((t) => t.type === "text" && t.containerId === e.id);
          const dx = (u.x ?? (e.x as number)) - (e.x as number);
          const dy = (u.y ?? (e.y as number)) - (e.y as number);
          if (u.text !== undefined && e.type !== "text") {
            if (lbl)
              out.set(lbl.id, bump(get(lbl.id) as El, { text: u.text, originalText: u.text }));
            else {
              const sh = out.get(e.id) as unknown as Parameters<typeof label>[0];
              out.set(e.id, sh as unknown as El);
              const t = label(sh, u.text) as unknown as El;
              out.set(t.id, t);
            }
          } else if (lbl && (dx || dy)) {
            const l = get(lbl.id) as El;
            out.set(lbl.id, bump(l, { x: (l.x as number) + dx, y: (l.y as number) + dy }));
          }
        }
        const fresh = [...out.values()].filter((e) => !live.has(e.id));
        if (fresh.length) await addElements(db, actor, board_id, fresh);
        await writeElements(
          db,
          actor,
          board_id,
          [...out.values()].filter((e) => live.has(e.id)),
        );
        return json({ updated: updates.map((u) => u.id) });
      }),
  );

  server.registerTool(
    "delete_elements",
    {
      description: "Delete elements (their labels go with them).",
      inputSchema: { board_id: z.string(), ids: z.array(z.string()).min(1).max(500) },
      annotations: { destructiveHint: true },
    },
    async ({ board_id, ids }) =>
      run(async () => {
        const { scene } = await openBoard(db, actor, board_id, "edit");
        const live = liveElements(scene);
        const gone = new Set(ids);
        for (const e of live)
          if (e.containerId && gone.has(e.containerId as string)) gone.add(e.id);
        const out = live.filter((e) => gone.has(e.id)).map((e) => bump(e, { isDeleted: true }));
        await writeElements(db, actor, board_id, out);
        return json({ deleted: out.map((e) => e.id) });
      }),
  );

  const markdownInput = {
    board_id: z.string(),
    x: z.number(),
    y: z.number(),
    width: z.number().min(240).max(1600).optional().describe("layout width in px (default 560)"),
    look: z.enum(["hand-drawn", "clean"]).optional(),
    dir: z
      .enum(["auto", "ltr", "rtl"])
      .optional()
      .describe("text direction; code stays left-to-right"),
  };

  server.registerTool(
    "add_markdown",
    {
      description:
        "Add a Markdown block: GitHub Markdown with tables, task lists, alerts (> [!NOTE]), math ($x^2$), code, and diagrams in ```mermaid or ```plantuml fences. Links: [Board](/s/<id>), [object](/s/<id>?el=<element>).",
      inputSchema: { ...markdownInput, markdown: z.string().min(1).max(100_000) },
    },
    async (a) =>
      run(async () => {
        const [block] = await addElements(db, actor, a.board_id, [
          markdownBlock(a.markdown, a.x, a.y, {
            width: a.width,
            look: a.look,
            dir: a.dir,
          }) as unknown as El,
        ]);
        return json({ id: block?.id, note: "it renders when the board is open in a browser" });
      }),
  );

  server.registerTool(
    "add_diagram",
    {
      description: "Add a Mermaid or PlantUML diagram (a Markdown block holding just that fence).",
      inputSchema: {
        ...markdownInput,
        kind: z.enum(["mermaid", "plantuml"]),
        source: z.string().min(1).max(100_000),
      },
    },
    async (a) =>
      run(async () => {
        const md = `\`\`\`${a.kind}\n${a.source.trim()}\n\`\`\``;
        const [block] = await addElements(db, actor, a.board_id, [
          markdownBlock(md, a.x, a.y, {
            width: a.width ?? 720,
            look: a.look,
            dir: a.dir,
          }) as unknown as El,
        ]);
        return json({ id: block?.id, note: "it renders when the board is open in a browser" });
      }),
  );

  server.registerTool(
    "upload_image",
    {
      description:
        "Upload a picture to the board (PNG, JPEG, GIF, WebP, AVIF or SVG; 10 MB at most), sent as base64. It is placed on the canvas at x,y, unless place is false. Either way the result has `markdown` (![](path)) to show it inside a Markdown block or note; only images uploaded this way show in Markdown.",
      inputSchema: {
        board_id: z.string(),
        data_base64: z
          .string()
          .min(8)
          .describe("the file's bytes in base64 (a data: URL works too)"),
        mime_type: z.enum([
          "image/png",
          "image/jpeg",
          "image/gif",
          "image/webp",
          "image/avif",
          "image/svg+xml",
        ]),
        x: z.number().optional().describe("needed when the image is placed"),
        y: z.number().optional().describe("needed when the image is placed"),
        width: z
          .number()
          .positive()
          .max(4000)
          .optional()
          .describe("default: its own size, at most 800px"),
        place: z
          .boolean()
          .optional()
          .describe("default true; false only uploads it, for use in Markdown"),
        name: z.string().max(100).optional().describe("alt text for the Markdown"),
      },
    },
    async (a) =>
      run(async () => {
        const raw = a.data_base64.replace(/^data:[^,]*,/, "");
        const bytes = new Uint8Array(Buffer.from(raw, "base64"));
        const { fileId, size } = await storeImage(db, actor, a.board_id, bytes, a.mime_type);
        const path = `/api/scenes/${a.board_id}/files/${fileId}`;
        const markdown = imageMarkdown(a.name ?? "image", path);
        if (a.place === false) return json({ path, markdown });
        if (a.x === undefined || a.y === undefined)
          throw new HttpError(400, "x and y are needed to place the image (or pass place: false)");
        const w = a.width ?? size.width;
        const h = Math.round((w * size.height) / size.width);
        const [img] = await addElements(db, actor, a.board_id, [
          image(fileId, a.x, a.y, w, h) as unknown as El,
        ]);
        return json({ id: img?.id, width: w, height: h, path, markdown });
      }),
  );

  server.registerTool(
    "add_note",
    {
      description:
        "Add a note beside the board (Markdown), optionally linked to elements. The color is its level (the board may rename them): red Critical, orange High, yellow Warning, violet Important, blue Info, teal Tip, green Done, gray Low.",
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
        "A picture of the board as it was last saved from a browser (may lag behind recent changes).",
      inputSchema: { board_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id }) =>
      run(async () => {
        const png = await boardThumbnail(db, actor, board_id);
        if (!png) return json({ note: "no picture yet: open the board in a browser once" });
        return {
          content: [
            {
              type: "image" as const,
              data: Buffer.from(png).toString("base64"),
              mimeType: "image/png",
            },
          ],
        };
      }),
  );

  return server;
}

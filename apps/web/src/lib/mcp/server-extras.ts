// Additional MCP tool groups (workspace hierarchy, folder rules, trash, search/backlinks,
// CAD inspection/alignment/dimensions, raw SVG & image assets, layers, templates, checkpoints,
// and Markdown board import/export). Keeps `server.ts` compact and easy to maintain.
import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DbLike } from "@sabbora/db";
import { imageMarkdown } from "@sabbora/rich-blocks/images";
import { z } from "zod";
import { boardLink } from "../board-links.ts";
import { HttpError } from "../http.ts";
import { getBacklinksForUser, getGraphForUser, searchContentForUser } from "../search-index.ts";
import {
  ensureFolderPathOp,
  getBoardLocation,
  getFolderContextOp,
  getWorkspaceTreeForActor,
  listFoldersForActor,
  listSpacesForActor,
  listTrashOp,
  moveItemOp,
  renameBoardOp,
  renameFolderOp,
  restoreItemOp,
  scenesInTokenScope,
  setFolderContextOp,
} from "../workspace-ops.ts";
import {
  type Actor,
  createCheckpointOp,
  listImagesOp,
  listVersionsOp,
  liveElements,
  mutateBoard,
  openBoard,
  personalSpaceId,
  restoreVersionOp,
  storeImage,
} from "./board-ops.ts";
import {
  boardToMarkdown,
  buildDimensionLine,
  buildFrame,
  computeAlignment,
  inspectLayout,
  metaOf,
  rerouteBoundArrows,
  resolveBoxOverlaps,
  splitMarkdownSections,
  withMeta,
} from "./cad.ts";
import { bump, type El, image, markdownBlock } from "./elements.ts";
import { type Box, boxesOf, boxOf, findSpot } from "./layout.ts";
import { boardWriteQueue, getBoardAiPauseState } from "./queue.ts";
import { BUILTIN_TEMPLATES } from "./templates.ts";
import { compareMarkdownWidths, smartMarkdownWidth } from "./text-metrics.ts";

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
const run = async <T>(body: () => Promise<T>) => {
  try {
    return (await body()) as never;
  } catch (e) {
    return fail(e) as never;
  }
};

const rounded = (b: Box) => ({
  x: Math.round(b.x),
  y: Math.round(b.y),
  width: Math.round(b.width),
  height: Math.round(b.height),
});

const color = z
  .string()
  .regex(/^(#[0-9a-fA-F]{3,8}|transparent)$/)
  .describe("CSS hex color like #1e1e1e, or transparent");

const atInput = z.object({
  beside: z.string().describe("an element id: place next to it"),
  side: z.enum(["right", "left", "below", "above"]).optional().describe("default right"),
  gap: z.number().min(0).max(400).optional().describe("px between them, default 48"),
});

export function registerExtraMcpTools(server: McpServer, db: DbLike, actor: Actor, appUrl: string) {
  /** keeps only boards a scoped token may see (search, backlinks, graph) */
  const inScope = (ids: string[]) => scenesInTokenScope(db, actor, ids);

  // ── Workspace, Spaces, Folders & Paths ──
  server.registerTool(
    "list_spaces",
    {
      description: "List all personal and shared spaces you can access, with IDs and roles.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => run(async () => json(await listSpacesForActor(db, actor))),
  );

  server.registerTool(
    "list_folders",
    {
      description:
        "List folders in a space (or inside a parent folder) with full paths, IDs, board counts, and whether the folder has AI style rules.",
      inputSchema: {
        space_id: z.string().optional().describe("omit for personal space"),
        parent_id: z.string().optional(),
        recursive: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ space_id, parent_id, recursive }) =>
      run(async () => {
        const sid = space_id ?? (await personalSpaceId(db, actor.user.id));
        return json(
          await listFoldersForActor(db, actor, {
            spaceId: sid,
            parentId: parent_id ?? null,
            recursive,
          }),
        );
      }),
  );

  server.registerTool(
    "get_workspace_tree",
    {
      description:
        "Get the full hierarchy (spaces → folders → boards) with paths and IDs in one call. Call this before creating a board so you know where it belongs.",
      inputSchema: {
        space_id: z.string().optional(),
        depth: z.number().int().min(1).max(12).optional(),
        include_boards: z.boolean().optional().describe("default true"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ space_id, depth, include_boards }) =>
      run(async () =>
        json(
          await getWorkspaceTreeForActor(db, actor, {
            spaceId: space_id,
            depth,
            includeBoards: include_boards,
          }),
        ),
      ),
  );

  server.registerTool(
    "create_folder",
    {
      description:
        "Create a folder (or nested path like 'Projects/2026/Auth', like mkdir -p) in your personal space or a shared space you can edit.",
      inputSchema: {
        name: z.string().min(1).max(200).optional().describe("single folder name"),
        path: z.string().min(1).max(500).optional().describe("nested path like Projects/2026/API"),
        space_id: z.string().optional().describe("omit for personal space"),
        parent_folder_id: z.string().optional(),
      },
    },
    async ({ name, path, space_id, parent_folder_id }) =>
      run(async () => {
        const targetPath = path ?? name;
        if (!targetPath) throw new HttpError(400, "give name or path");
        const sid = space_id ?? (await personalSpaceId(db, actor.user.id));
        const res = await ensureFolderPathOp(db, actor, sid, targetPath, parent_folder_id ?? null);
        return json({ ...res, space_id: sid });
      }),
  );

  server.registerTool(
    "rename_folder",
    {
      description: "Rename a folder you can edit.",
      inputSchema: { folder_id: z.string(), name: z.string().min(1).max(200) },
    },
    async ({ folder_id, name }) =>
      run(async () => json(await renameFolderOp(db, actor, folder_id, name))),
  );

  server.registerTool(
    "rename_board",
    {
      description: "Rename a board you can edit.",
      inputSchema: { board_id: z.string(), title: z.string().min(1).max(200) },
    },
    async ({ board_id, title }) =>
      run(async () => json(await renameBoardOp(db, actor, board_id, title))),
  );

  server.registerTool(
    "move_item",
    {
      description:
        "Move a board or folder into another folder of the same space (null = space root).",
      inputSchema: {
        kind: z.enum(["scene", "collection"]),
        id: z.string(),
        target_folder_id: z.string().nullable(),
      },
    },
    async ({ kind, id, target_folder_id }) =>
      run(async () => json(await moveItemOp(db, actor, kind, id, target_folder_id))),
  );

  server.registerTool(
    "get_folder_context",
    {
      description:
        "Read a folder's design rules (Markdown) and style defaults (colors, dir, look, scale).",
      inputSchema: { folder_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ folder_id }) => run(async () => json(await getFolderContextOp(db, actor, folder_id))),
  );

  server.registerTool(
    "set_folder_context",
    {
      description:
        "Save design rules and style defaults on a folder so AI follows them for every board inside.",
      inputSchema: {
        folder_id: z.string(),
        rules_md: z.string().max(20_000).optional(),
        style_defaults: z
          .object({
            colors: z.record(z.string(), z.string()).optional(),
            font: z.enum(["hand", "normal", "code"]).optional(),
            dir: z.enum(["auto", "ltr", "rtl"]).optional(),
            look: z.enum(["hand-drawn", "clean"]).optional(),
            gridSize: z.number().positive().max(200).optional(),
            scale: z
              .object({ pxPerUnit: z.number().positive(), unit: z.string().max(16) })
              .optional(),
            naming: z.string().max(200).optional(),
          })
          .optional(),
      },
    },
    async ({ folder_id, rules_md, style_defaults }) =>
      run(async () =>
        json(
          await setFolderContextOp(db, actor, folder_id, {
            rulesMd: rules_md,
            styleDefaults: style_defaults,
          }),
        ),
      ),
  );

  server.registerTool(
    "list_trash",
    {
      description: "List soft-deleted boards and folders that can be restored.",
      inputSchema: { space_id: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ space_id }) => run(async () => json(await listTrashOp(db, actor, space_id))),
  );

  server.registerTool(
    "restore_item",
    {
      description: "Restore a deleted board or folder from Trash.",
      inputSchema: { kind: z.enum(["scene", "collection"]), id: z.string() },
    },
    async ({ kind, id }) => run(async () => json(await restoreItemOp(db, actor, kind, id))),
  );

  // ── Full-Text Search & Backlinks / Graph ──
  server.registerTool(
    "search_content",
    {
      description:
        "Full-text search (Arabic & English) across board titles, text elements, Markdown blocks, and notes. Returns matching element links.",
      inputSchema: {
        query: z.string().min(1).max(200),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit }) =>
      run(async () => {
        const hits = await searchContentForUser(db, actor.user, query, limit ?? 30, inScope);
        return json(hits.map((h) => ({ ...h, url: `${appUrl}${h.url}` })));
      }),
  );

  server.registerTool(
    "get_backlinks",
    {
      description: "List boards/elements/notes that link to this board.",
      inputSchema: { board_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id }) =>
      run(async () => {
        await openBoard(db, actor, board_id);
        return json(await getBacklinksForUser(db, actor.user, board_id, inScope));
      }),
  );

  server.registerTool(
    "get_graph",
    {
      description: "Get the link graph (nodes and edges) between all boards you can access.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => run(async () => json(await getGraphForUser(db, actor.user, inScope))),
  );

  // ── CAD Inspection, Text Fit & Drafting Tools ──
  server.registerTool(
    "inspect_layout",
    {
      description:
        "Run a CAD-grade audit on a board: finds overlapping shapes, cramped/overflowing Arabic & English text, tall-narrow Markdown blocks (with recommended widths), crossing arrows, and pending renders.",
      inputSchema: { board_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id }) =>
      run(async () => {
        const { scene } = await openBoard(db, actor, board_id);
        return json(inspectLayout(liveElements(scene)));
      }),
  );

  server.registerTool(
    "measure_markdown",
    {
      description:
        "Preview how a Markdown block wraps across candidate widths (Arabic, tables, code, diagrams) so you pick the cleanest width before placing it.",
      inputSchema: {
        markdown: z.string().min(1).max(100_000),
        widths: z.array(z.number().min(200).max(1600)).max(8).optional(),
        font_size: z.number().min(8).max(72).optional(),
        look: z.enum(["hand-drawn", "clean"]).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ markdown, widths, font_size, look }) =>
      run(async () =>
        json(
          compareMarkdownWidths(
            markdown,
            widths ?? [360, 560, 720, 960],
            font_size ?? 20,
            look ?? "hand-drawn",
          ),
        ),
      ),
  );

  server.registerTool(
    "align_and_distribute",
    {
      description:
        "Align or evenly distribute elements (left, center_x, right, top, center_y, bottom, distribute_h, distribute_v, row, column, grid) and auto-reroute bound arrows.",
      inputSchema: {
        board_id: z.string(),
        ids: z.array(z.string()).min(2).max(200),
        mode: z.enum([
          "left",
          "center_x",
          "right",
          "top",
          "center_y",
          "bottom",
          "distribute_h",
          "distribute_v",
          "row",
          "column",
          "grid",
        ]),
        gap: z.number().min(0).max(500).optional(),
        columns: z.number().int().min(1).max(20).optional(),
        dry_run: z.boolean().optional(),
      },
    },
    async ({ board_id, ids, mode, gap, columns, dry_run }) =>
      run(async () =>
        json(
          await mutateBoard(
            db,
            actor,
            board_id,
            "align_and_distribute",
            async ({ live }) => {
              const byId = new Map(live.map((e) => [e.id, e]));
              const items = ids
                .map((id) => byId.get(id))
                .filter((e): e is El => Boolean(e))
                .map((e) => ({ id: e.id, box: boxOf(e as Record<string, unknown>) }));
              const patches = computeAlignment(items, mode, { gap, columns });
              const out: El[] = [];
              const movedIds = new Set<string>();
              const nextLive = new Map(byId);
              for (const [id, pos] of patches) {
                const e = byId.get(id) as El;
                const dx = pos.x - (e.x as number);
                const dy = pos.y - (e.y as number);
                if (!dx && !dy) continue;
                const updated = bump(e, { x: pos.x, y: pos.y });
                out.push(updated);
                nextLive.set(id, updated);
                movedIds.add(id);
                const lbl = live.find((t) => t.type === "text" && t.containerId === id);
                if (lbl) {
                  const lUp = bump(lbl, { x: (lbl.x as number) + dx, y: (lbl.y as number) + dy });
                  out.push(lUp);
                  nextLive.set(lbl.id, lUp);
                }
              }
              const arrows = rerouteBoundArrows([...nextLive.values()], movedIds).map((a) =>
                bump(a, {}),
              );
              out.push(...arrows);
              return {
                changed: out,
                result: {
                  dry_run: Boolean(dry_run),
                  moved: [...movedIds],
                  rerouted_arrows: arrows.map((a) => a.id),
                  positions: Object.fromEntries(patches),
                },
              };
            },
            { dryRun: dry_run },
          ),
        ),
      ),
  );

  server.registerTool(
    "resolve_overlaps",
    {
      description:
        "Push overlapping elements apart while keeping locked or user-owned elements fixed, and reroute bound arrows.",
      inputSchema: {
        board_id: z.string(),
        ids: z
          .array(z.string())
          .max(200)
          .optional()
          .describe("limit to these ids (omit = all unlocked)"),
        gap: z.number().min(8).max(300).optional(),
        only_ai_layer: z.boolean().optional(),
        dry_run: z.boolean().optional(),
      },
    },
    async ({ board_id, ids, gap, only_ai_layer, dry_run }) =>
      run(async () =>
        json(
          await mutateBoard(
            db,
            actor,
            board_id,
            "resolve_overlaps",
            async ({ live }) => {
              const set = ids?.length ? new Set(ids) : null;
              const shapes = live.filter(
                (e) =>
                  !(e.type === "text" && e.containerId) &&
                  e.type !== "arrow" &&
                  e.type !== "line" &&
                  e.type !== "frame",
              );
              const patches = resolveBoxOverlaps(
                shapes.map((e) => ({
                  id: e.id,
                  box: boxOf(e as Record<string, unknown>),
                  fixed:
                    Boolean(e.locked) ||
                    (set !== null && !set.has(e.id)) ||
                    (Boolean(only_ai_layer) && metaOf(e).owner !== "ai"),
                })),
                gap ?? 32,
              );
              const byId = new Map(live.map((e) => [e.id, e]));
              const nextLive = new Map(byId);
              const out: El[] = [];
              const movedIds = new Set<string>();
              for (const [id, pos] of patches) {
                const e = byId.get(id) as El;
                const dx = pos.x - (e.x as number);
                const dy = pos.y - (e.y as number);
                const updated = bump(e, { x: pos.x, y: pos.y });
                out.push(updated);
                nextLive.set(id, updated);
                movedIds.add(id);
                const lbl = live.find((t) => t.type === "text" && t.containerId === id);
                if (lbl) {
                  const lUp = bump(lbl, { x: (lbl.x as number) + dx, y: (lbl.y as number) + dy });
                  out.push(lUp);
                  nextLive.set(lbl.id, lUp);
                }
              }
              const arrows = rerouteBoundArrows([...nextLive.values()], movedIds).map((a) =>
                bump(a, {}),
              );
              out.push(...arrows);
              return {
                changed: out,
                result: {
                  dry_run: Boolean(dry_run),
                  moved_count: movedIds.size,
                  positions: Object.fromEntries(patches),
                },
              };
            },
            { dryRun: dry_run },
          ),
        ),
      ),
  );

  server.registerTool(
    "add_dimension_line",
    {
      description:
        "Draw a CAD-style dimension line (`<── 240 px ──>` or scaled with folder units like `4.8 m`) between two coordinates.",
      inputSchema: {
        board_id: z.string(),
        x1: z.number(),
        y1: z.number(),
        x2: z.number(),
        y2: z.number(),
        label: z.string().max(80).optional(),
        px_per_unit: z.number().positive().optional(),
        unit: z.string().max(16).optional(),
        color: color.optional(),
        layer: z.string().max(60).optional(),
      },
    },
    async (a) =>
      run(async () =>
        json(
          await mutateBoard(db, actor, a.board_id, "add_dimension_line", async ({ scene }) => {
            const loc = await getBoardLocation(db, scene);
            const els = buildDimensionLine({
              x1: a.x1,
              y1: a.y1,
              x2: a.x2,
              y2: a.y2,
              label: a.label,
              pxPerUnit: a.px_per_unit ?? loc.style_defaults?.scale?.pxPerUnit,
              unit: a.unit ?? loc.style_defaults?.scale?.unit,
              color: a.color,
              layer: a.layer,
            });
            return {
              added: els,
              result: {
                element_ids: els.map((e) => e.id),
                length_px: Math.round(Math.hypot(a.x2 - a.x1, a.y2 - a.y1)),
              },
            };
          }),
        ),
      ),
  );

  server.registerTool(
    "create_frame",
    {
      description:
        "Create a named frame (also serves as a slide in Presentation Mode and a section in Markdown export).",
      inputSchema: {
        board_id: z.string(),
        name: z.string().min(1).max(120),
        x: z.number(),
        y: z.number(),
        width: z.number().positive().max(10_000),
        height: z.number().positive().max(10_000),
        layer: z.string().max(60).optional(),
      },
    },
    async (a) =>
      run(async () =>
        json(
          await mutateBoard(db, actor, a.board_id, "create_frame", async () => {
            const f = withMeta(buildFrame(a.name, a.x, a.y, a.width, a.height), {
              layer: a.layer ?? "frames",
              owner: "ai",
            });
            return {
              added: [f],
              result: { id: f.id, name: a.name, ...rounded(boxOf(f as Record<string, unknown>)) },
            };
          }),
        ),
      ),
  );

  // ── Raw SVG & Image Asset Management ──
  server.registerTool(
    "add_svg",
    {
      description:
        "Add raw SVG XML markup directly to a board (no base64 encoding needed!). Validated strictly for security (no scripts, foreignObject, or external URLs). Returns the box, path, markdown, and any font/viewBox warnings.",
      inputSchema: {
        board_id: z.string(),
        svg: z.string().min(10).max(500_000).describe("raw <svg ...>...</svg> markup"),
        x: z.number().optional(),
        y: z.number().optional(),
        at: atInput.optional(),
        width: z.number().positive().max(4000).optional(),
        height: z.number().positive().max(4000).optional(),
        place: z.boolean().optional().describe("default true; false only stores it for Markdown"),
        name: z.string().max(100).optional(),
        layer: z.string().max(60).optional(),
      },
    },
    async (a) =>
      run(async () => {
        const bytes = new TextEncoder().encode(a.svg.trim());
        const stored = await storeImage(db, actor, a.board_id, bytes, "image/svg+xml");
        const path = `/api/scenes/${a.board_id}/files/${stored.fileId}`;
        const markdown = imageMarkdown(a.name ?? "svg", path);
        if (a.place === false) {
          return json({
            file_id: stored.fileId,
            path,
            markdown,
            deduplicated: stored.deduplicated,
            warnings: stored.warnings,
          });
        }
        const ratio = stored.rawSize.width / Math.max(1, stored.rawSize.height);
        const w = a.width ?? (a.height ? Math.round(a.height * ratio) : stored.size.width);
        const h = a.height ?? Math.round(w / ratio);
        return json(
          await mutateBoard(db, actor, a.board_id, "add_svg", async ({ live }) => {
            const spot = a.at
              ? findSpot(boxesOf(live as Record<string, unknown>[]), w, h, {
                  near: boxOf(
                    (live.find((e) => e.id === a.at?.beside) ??
                      (() => {
                        throw new HttpError(404, `no element ${a.at?.beside}`);
                      })()) as Record<string, unknown>,
                  ),
                  side: a.at.side,
                  gap: a.at.gap,
                })
              : { x: a.x ?? 0, y: a.y ?? 0 };
            const img = withMeta(image(stored.fileId, spot.x, spot.y, w, h) as unknown as El, {
              layer: a.layer,
              owner: "ai",
            });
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
    "list_images",
    {
      description:
        "List all images and SVGs uploaded to a board, with file IDs, Markdown links, and elements using them.",
      inputSchema: { board_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id }) => run(async () => json(await listImagesOp(db, actor, board_id))),
  );

  server.registerTool(
    "place_image",
    {
      description:
        "Place another copy of an already-uploaded image/SVG on the board by `file_id` without re-uploading bytes.",
      inputSchema: {
        board_id: z.string(),
        file_id: z.string(),
        x: z.number().optional(),
        y: z.number().optional(),
        at: atInput.optional(),
        width: z.number().positive().max(4000).optional(),
        height: z.number().positive().max(4000).optional(),
        layer: z.string().max(60).optional(),
      },
    },
    async (a) =>
      run(async () => {
        const files = await listImagesOp(db, actor, a.board_id);
        const found = files.find((f) => f.file_id === a.file_id);
        if (!found) throw new HttpError(404, `image ${a.file_id} not found on this board`);
        const w = a.width ?? 400;
        const h = a.height ?? 300;
        return json(
          await mutateBoard(db, actor, a.board_id, "place_image", async ({ live }) => {
            const spot = a.at
              ? findSpot(boxesOf(live as Record<string, unknown>[]), w, h, {
                  near: boxOf(
                    (live.find((e) => e.id === a.at?.beside) ??
                      (() => {
                        throw new HttpError(404, `no element ${a.at?.beside}`);
                      })()) as Record<string, unknown>,
                  ),
                  side: a.at.side,
                  gap: a.at.gap,
                })
              : { x: a.x ?? 0, y: a.y ?? 0 };
            const img = withMeta(image(a.file_id, spot.x, spot.y, w, h) as unknown as El, {
              layer: a.layer,
              owner: "ai",
            });
            return {
              added: [img],
              result: {
                id: img.id,
                file_id: a.file_id,
                ...rounded({ ...spot, width: w, height: h }),
              },
            };
          }),
        );
      }),
  );

  // ── Layers ──
  server.registerTool(
    "list_layers",
    {
      description:
        "List logical layers on a board (stored in customData.sabbora.layer) and element counts per layer.",
      inputSchema: { board_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id }) =>
      run(async () => {
        const { scene } = await openBoard(db, actor, board_id);
        const counts = new Map<string, { count: number; locked: number }>();
        for (const e of liveElements(scene)) {
          if (e.type === "text" && e.containerId) continue;
          const name = metaOf(e).layer ?? "default";
          const cur = counts.get(name) ?? { count: 0, locked: 0 };
          cur.count++;
          if (e.locked) cur.locked++;
          counts.set(name, cur);
        }
        return json([...counts.entries()].map(([name, info]) => ({ name, ...info })));
      }),
  );

  server.registerTool(
    "manage_layer",
    {
      description:
        "Lock, unlock, or clear elements on a specific logical layer without touching other layers.",
      inputSchema: {
        board_id: z.string(),
        layer: z.string().min(1).max(60),
        action: z.enum(["lock", "unlock", "delete"]),
      },
    },
    async ({ board_id, layer, action }) =>
      run(async () =>
        json(
          await mutateBoard(db, actor, board_id, "manage_layer", async ({ live }) => {
            const targets = live.filter((e) => (metaOf(e).layer ?? "default") === layer);
            const changed = targets.map((e) =>
              action === "delete"
                ? bump(e, { isDeleted: true })
                : bump(e, { locked: action === "lock" }),
            );
            return { changed, result: { layer, action, affected: changed.length } };
          }),
        ),
      ),
  );

  // ── Templates ──
  server.registerTool(
    "list_templates",
    {
      description:
        "List built-in diagram and architecture templates (system_design, flowchart, erd, sequence, sprint_retro, floor_plan).",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      run(async () =>
        json(
          BUILTIN_TEMPLATES.map((t) => ({
            id: t.id,
            name: t.name,
            description: t.description,
            tags: t.tags,
          })),
        ),
      ),
  );

  server.registerTool(
    "apply_template",
    {
      description: "Insert a built-in template onto a board at a free spot (or x/y).",
      inputSchema: {
        board_id: z.string(),
        template_id: z.string(),
        x: z.number().optional(),
        y: z.number().optional(),
      },
    },
    async ({ board_id, template_id, x, y }) =>
      run(async () => {
        const tpl = BUILTIN_TEMPLATES.find((t) => t.id === template_id);
        if (!tpl) throw new HttpError(404, `unknown template ${template_id}`);
        return json(
          await mutateBoard(db, actor, board_id, "apply_template", async ({ live }) => {
            const spot =
              x !== undefined && y !== undefined
                ? { x, y }
                : findSpot(boxesOf(live as Record<string, unknown>[]), 900, 400);
            const els = tpl.build(spot.x, spot.y);
            return {
              added: els,
              result: { template_id, element_ids: els.map((e) => e.id), origin: spot },
            };
          }),
        );
      }),
  );

  // ── Checkpoints / Version History & Queue Status ──
  server.registerTool(
    "create_checkpoint",
    {
      description: "Save a named snapshot checkpoint of the board before a big AI edit.",
      inputSchema: { board_id: z.string(), label: z.string().min(1).max(200) },
    },
    async ({ board_id, label }) =>
      run(async () => json(await createCheckpointOp(db, actor, board_id, label, "ai"))),
  );

  server.registerTool(
    "list_versions",
    {
      description: "List saved checkpoints/versions for a board (newest first).",
      inputSchema: { board_id: z.string(), limit: z.number().int().min(1).max(100).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id, limit }) =>
      run(async () => json(await listVersionsOp(db, actor, board_id, limit))),
  );

  server.registerTool(
    "restore_version",
    {
      description:
        "Restore a board to a saved checkpoint version (creates an automatic safety backup first).",
      inputSchema: { board_id: z.string(), version_id: z.string() },
    },
    async ({ board_id, version_id }) =>
      run(async () => json(await restoreVersionOp(db, actor, board_id, version_id))),
  );

  server.registerTool(
    "get_queue_status",
    {
      description:
        "Check whether AI edits are paused on a board and how many queued requests are waiting.",
      inputSchema: { board_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id }) =>
      run(async () => {
        await openBoard(db, actor, board_id);
        const p = await getBoardAiPauseState(board_id);
        return json({
          board_id,
          paused: Boolean(p),
          reason: p?.reason ?? null,
          queue_depth: boardWriteQueue.depth(board_id),
        });
      }),
  );

  // ── Board ↔ Markdown Export / Import ──
  server.registerTool(
    "export_board_markdown",
    {
      description:
        "Export the entire board as compact, structured Markdown (Frames → headings, blocks, shapes, diagrams).",
      inputSchema: { board_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ board_id }) =>
      run(async () => {
        const { scene } = await openBoard(db, actor, board_id);
        return json({
          board_id,
          title: scene.title,
          url: boardLink(appUrl, board_id),
          markdown: boardToMarkdown(scene.title, liveElements(scene)),
        });
      }),
  );

  server.registerTool(
    "import_markdown",
    {
      description:
        "Split a Markdown document by headings into nicely spaced Markdown blocks placed on the board.",
      inputSchema: {
        board_id: z.string(),
        markdown: z.string().min(1).max(100_000),
        width: z.number().min(280).max(1200).optional(),
        gap: z.number().min(20).max(200).optional(),
        layer: z.string().max(60).optional(),
      },
    },
    async ({ board_id, markdown, width, gap, layer }) =>
      run(async () =>
        json(
          await mutateBoard(db, actor, board_id, "import_markdown", async ({ live }) => {
            const sections = splitMarkdownSections(markdown);
            const start = findSpot(boxesOf(live as Record<string, unknown>[]), width ?? 640, 300);
            let y = start.y;
            const added: El[] = [];
            const step = gap ?? 48;
            for (const sec of sections) {
              const w = width ?? smartMarkdownWidth(sec.body);
              const block = withMeta(
                markdownBlock(sec.body, start.x, y, { width: w }) as unknown as El,
                {
                  layer: layer ?? "docs",
                  owner: "ai",
                },
              );
              added.push(block);
              y += (block.height as number) + step;
            }
            return {
              added,
              result: { sections: sections.length, element_ids: added.map((e) => e.id) },
            };
          }),
        ),
      ),
  );
}

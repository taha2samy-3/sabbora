// MCP tools for Excalidraw libraries (ADR 0041): find reusable shapes (icons, stencils) in
// your library or the public catalog, install and remove libraries, save board elements as
// library items, and place items on a board where arrows can attach to them.
import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DbLike } from "@sabbora/db";
import { z } from "zod";
import { HttpError } from "../http.ts";
import { iconSvg, searchIcons } from "../icons.ts";
import {
  catalogPreviewUrl,
  getCatalog,
  getLibrary,
  installLibrary,
  removeFromLibrary,
  sourceIndex,
  updateLibrary,
} from "../library.ts";
import {
  addItems,
  anchorOf,
  cloneItemForBoard,
  describeItem,
  itemBox,
  itemFromElements,
  type LibElement,
  searchCatalog,
  searchItems,
} from "../library-core.ts";
import { type Actor, liveElements, mutateBoard, openBoard, storeImage } from "./board-ops.ts";
import { type El, image, text } from "./elements.ts";
import { type Box, boxesOf, boxOf, findSpot } from "./layout.ts";

const json = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});
const run = async <T>(body: () => Promise<T>) => {
  try {
    return (await body()) as never;
  } catch (e) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }],
    } as never;
  }
};
const needWrite = (actor: Actor) => {
  if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");
};
const r = (n: number) => Math.round(n);
const randomGroup = () => crypto.randomUUID().replace(/-/g, "").slice(0, 20);

export function registerLibraryMcpTools(server: McpServer, db: DbLike, actor: Actor) {
  const userId = actor.user.id;

  server.registerTool(
    "list_library",
    {
      description:
        "Items in your Excalidraw library (the editor's Library panel): id, name, size, the text inside and the library it came from. Search by words to find e.g. 'database', 'kubernetes', 'user'. Place one with place_library_items.",
      inputSchema: {
        query: z.string().max(200).optional(),
        limit: z.number().int().min(1).max(200).optional().describe("default 50"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit }) =>
      run(async () => {
        const lib = await getLibrary(db, userId);
        const src = sourceIndex(lib);
        const hits = searchItems(lib.items, query ?? "", src);
        return json({
          total: lib.items.length,
          matches: hits.length,
          installed_libraries: Object.entries(lib.sources).map(([key, s]) => ({
            key,
            name: s.name,
            items: s.itemIds.length,
          })),
          items: hits.slice(0, limit ?? 50).map((i) => describeItem(i, src)),
        });
      }),
  );

  server.registerTool(
    "search_library_catalog",
    {
      description:
        "Search the public Excalidraw library catalog (icons and stencils: cloud, kubernetes, network, UML, people...). Answers catalog libraries with their item names; install one with install_library.",
      inputSchema: {
        query: z.string().min(1).max(200),
        limit: z.number().int().min(1).max(50).optional().describe("default 10"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit }) =>
      run(async () => {
        const [catalog, lib] = await Promise.all([getCatalog(), getLibrary(db, userId)]);
        const installed = new Set(Object.values(lib.sources).map((s) => s.catalogId));
        return json(
          searchCatalog(catalog, query)
            .slice(0, limit ?? 10)
            .map((e) => ({
              catalog_id: e.id,
              name: e.name,
              description: e.description ?? "",
              authors: (e.authors ?? []).map((a) => a.name),
              item_names: (e.itemNames ?? []).slice(0, 40),
              item_count: e.itemNames?.length ?? null,
              updated: e.updated ?? null,
              preview_url: catalogPreviewUrl(e.preview),
              installed: installed.has(e.id),
            })),
        );
      }),
  );

  server.registerTool(
    "install_library",
    {
      description:
        "Install a library into your library: a catalog_id from search_library_catalog, or the url of a .excalidrawlib file on an allowed host. Items already there are skipped. Answers the new items.",
      inputSchema: {
        catalog_id: z.string().max(100).optional(),
        url: z.url().max(2000).optional(),
      },
    },
    async ({ catalog_id, url }) =>
      run(async () => {
        needWrite(actor);
        if (!catalog_id && !url) throw new HttpError(400, "give catalog_id or url");
        const done = await installLibrary(db, userId, { catalogId: catalog_id, url });
        const src = new Map(done.added.map((i) => [i.id, done.name]));
        return json({
          library: done.name,
          key: done.key,
          added: done.added.length,
          skipped_duplicates: done.skipped,
          items: done.added.slice(0, 100).map((i) => describeItem(i, src)),
          note: "open editors pick the new items up within a few seconds",
        });
      }),
  );

  server.registerTool(
    "remove_library_items",
    {
      description:
        "Remove items from your library: by item ids, or every item an installed library brought (library = its name, catalog id or key from list_library).",
      inputSchema: {
        item_ids: z.array(z.string()).max(2000).optional(),
        library: z.string().max(200).optional(),
      },
    },
    async ({ item_ids, library }) =>
      run(async () => {
        needWrite(actor);
        if (!item_ids?.length && !library) throw new HttpError(400, "give item_ids or library");
        const { result } = await removeFromLibrary(db, userId, { itemIds: item_ids, library });
        return json(result);
      }),
  );

  server.registerTool(
    "add_to_library",
    {
      description:
        "Save elements of a board as one item in your library (shapes with their labels and the arrows between them; not images), so you or the editor can reuse it.",
      inputSchema: {
        board_id: z.string(),
        element_ids: z.array(z.string()).min(1).max(500),
        name: z.string().max(200).optional(),
      },
    },
    async ({ board_id, element_ids, name }) =>
      run(async () => {
        needWrite(actor);
        const { scene } = await openBoard(db, actor, board_id);
        const live = liveElements(scene) as unknown as LibElement[];
        const want = new Set(element_ids);
        // bring a shape's label and a label's shape along
        for (const e of live) {
          if (want.has(e.id) && typeof e.containerId === "string") want.add(e.containerId);
          if (typeof e.containerId === "string" && want.has(e.containerId)) want.add(e.id);
        }
        const picked = live.filter((e) => want.has(e.id));
        if (picked.length === 0)
          throw new HttpError(404, "none of those elements are on the board");
        const item = itemFromElements(picked, name);
        const { result } = await updateLibrary(db, userId, (lib) => {
          const { items, added } = addItems(lib.items, [item]);
          return { lib: { items, sources: lib.sources }, result: added[0] ?? null };
        });
        if (!result) return json({ note: "the library already has this drawing" });
        return json(describeItem(result, new Map()));
      }),
  );

  const placement = z.object({
    item_id: z.string(),
    ref: z.string().max(64).optional().describe("your name for it, for at.beside of later ones"),
    x: z.number().optional(),
    y: z.number().optional(),
    at: z
      .object({
        beside: z
          .string()
          .describe("an element id on the board, or the ref of an earlier placement"),
        side: z.enum(["right", "left", "below", "above"]).optional(),
        gap: z.number().min(0).max(2000).optional(),
      })
      .optional(),
    scale: z.number().min(0.1).max(10).optional().describe("1 = the item's own size"),
    width: z.number().min(10).max(4000).optional().describe("scale the item to this width"),
    label: z.string().max(200).optional().describe("a caption under the item"),
  });

  server.registerTool(
    "place_library_items",
    {
      description:
        "Put library items on a board: each at x/y, beside an element or an earlier placement (at), or in the next free spot. Each copy is grouped (with its label) and answers anchor_id: the shape to connect arrows to with add_shapes (from_id / to_id).",
      inputSchema: {
        board_id: z.string(),
        placements: z.array(placement).min(1).max(100),
      },
    },
    async ({ board_id, placements }) =>
      run(async () => {
        const lib = await getLibrary(db, userId);
        const byId = new Map(lib.items.map((i) => [i.id, i]));
        for (const p of placements)
          if (!byId.has(p.item_id))
            throw new HttpError(404, `no library item ${p.item_id}: see list_library`);
        return json(
          await mutateBoard(db, actor, board_id, "place_library_items", async ({ live }) => {
            const boxes: Box[] = boxesOf(live as Record<string, unknown>[]);
            const refs = new Map<string, Box>();
            const added: El[] = [];
            const placed = [];
            for (const p of placements) {
              const item = byId.get(p.item_id);
              if (!item) continue;
              const own = itemBox(item);
              const scale = p.width && own.width > 0 ? p.width / own.width : (p.scale ?? 1);
              const w = own.width * scale;
              const h = own.height * scale + (p.label ? 32 : 0);
              let spot: { x: number; y: number };
              if (p.x !== undefined && p.y !== undefined) spot = { x: p.x, y: p.y };
              else if (p.at) {
                const near =
                  refs.get(p.at.beside) ??
                  (() => {
                    const el = live.find((e) => e.id === p.at?.beside);
                    return el ? boxOf(el as Record<string, unknown>) : undefined;
                  })();
                if (!near) throw new HttpError(404, `at.beside ${p.at.beside} is not on the board`);
                spot = findSpot(boxes, w, h, { near, side: p.at.side, gap: p.at.gap });
              } else spot = findSpot(boxes, w, h, {});
              const els = cloneItemForBoard(item, spot.x, spot.y, scale) as unknown as El[];
              const group = randomGroup();
              let labelId: string | null = null;
              if (p.label) {
                const t = text(p.label, spot.x + w / 2, spot.y + own.height * scale + 8, {
                  fontSize: 16,
                  align: "center",
                }) as unknown as El;
                t.x = Number(t.x) - Number(t.width) / 2;
                labelId = t.id;
                els.push(t);
              }
              for (const e of els) e.groupIds = [...((e.groupIds as string[]) ?? []), group];
              const anchor = anchorOf(els as unknown as LibElement[]);
              const box = { x: spot.x, y: spot.y, width: w, height: h };
              boxes.push(box);
              if (p.ref) refs.set(p.ref, box);
              added.push(...els);
              placed.push({
                ref: p.ref ?? null,
                item_id: p.item_id,
                name: item.name ?? null,
                anchor_id: anchor?.id ?? null,
                label_id: labelId,
                element_ids: els.map((e) => e.id),
                x: r(box.x),
                y: r(box.y),
                width: r(box.width),
                height: r(box.height),
              });
            }
            return { added, result: { placed } };
          }),
        );
      }),
  );

  server.registerTool(
    "search_icons",
    {
      description:
        "Search logos and icons on the internet (Iconify: brand logos like rabbitmq, postgresql, redis, nginx, react, kubernetes, aws, plus general icons). Answers icon names (set:name), colored logos first. Put them on a board with place_icons. Use when the library has no good item.",
      inputSchema: {
        query: z.string().min(1).max(100),
        style: z.enum(["color", "mono", "any"]).optional().describe("default any (colored first)"),
        limit: z.number().int().min(1).max(40).optional().describe("default 12"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, style, limit }) =>
      run(async () => json(await searchIcons(query, limit ?? 12, style ?? "any"))),
  );

  const iconPlacement = z.object({
    icon: z.string().describe("set:name from search_icons, e.g. logos:rabbitmq-icon"),
    ref: z.string().max(64).optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    at: placement.shape.at,
    size: z.number().min(16).max(1000).optional().describe("height in px, default 96"),
    label: z.string().max(200).optional().describe("a caption under the icon"),
  });

  server.registerTool(
    "place_icons",
    {
      description:
        "Download icons (from search_icons) as SVG images, check them, upload them to the board and place them: at x/y, beside an element or an earlier placement (at), or in the next free spot. Each answers anchor_id for add_shapes arrows (from_id / to_id).",
      inputSchema: { board_id: z.string(), placements: z.array(iconPlacement).min(1).max(50) },
    },
    async ({ board_id, placements }) =>
      run(async () => {
        // download and store first (each SVG goes through the board's image checks)
        const stored = new Map<string, Awaited<ReturnType<typeof storeImage>>>();
        for (const icon of new Set(placements.map((p) => p.icon))) {
          const bytes = await iconSvg(icon);
          stored.set(icon, await storeImage(db, actor, board_id, bytes, "image/svg+xml"));
        }
        return json(
          await mutateBoard(db, actor, board_id, "place_icons", async ({ live }) => {
            const boxes: Box[] = boxesOf(live as Record<string, unknown>[]);
            const refs = new Map<string, Box>();
            const added: El[] = [];
            const placed = [];
            for (const p of placements) {
              const file = stored.get(p.icon);
              if (!file) continue;
              const h0 = p.size ?? 96;
              const w0 = Math.round((h0 * file.rawSize.width) / Math.max(1, file.rawSize.height));
              const h = h0 + (p.label ? 32 : 0);
              let spot: { x: number; y: number };
              if (p.x !== undefined && p.y !== undefined) spot = { x: p.x, y: p.y };
              else if (p.at) {
                const near =
                  refs.get(p.at.beside) ??
                  (() => {
                    const el = live.find((e) => e.id === p.at?.beside);
                    return el ? boxOf(el as Record<string, unknown>) : undefined;
                  })();
                if (!near) throw new HttpError(404, `at.beside ${p.at.beside} is not on the board`);
                spot = findSpot(boxes, Math.max(w0, 120), h, {
                  near,
                  side: p.at.side,
                  gap: p.at.gap,
                });
              } else spot = findSpot(boxes, Math.max(w0, 120), h, {});
              const img = image(file.fileId, spot.x, spot.y, w0, h0) as unknown as El;
              const els: El[] = [img];
              let labelId: string | null = null;
              if (p.label) {
                const t = text(p.label, spot.x + w0 / 2, spot.y + h0 + 8, {
                  fontSize: 16,
                  align: "center",
                }) as unknown as El;
                t.x = Number(t.x) - Number(t.width) / 2;
                labelId = t.id;
                els.push(t);
                const g = randomGroup();
                for (const e of els) e.groupIds = [g];
              }
              const box = { x: spot.x, y: spot.y, width: w0, height: h };
              boxes.push(box);
              if (p.ref) refs.set(p.ref, box);
              added.push(...els);
              placed.push({
                ref: p.ref ?? null,
                icon: p.icon,
                anchor_id: img.id,
                label_id: labelId,
                file_id: file.fileId,
                x: r(box.x),
                y: r(box.y),
                width: r(box.width),
                height: r(box.height),
              });
            }
            return { added, result: { placed } };
          }),
        );
      }),
  );
}

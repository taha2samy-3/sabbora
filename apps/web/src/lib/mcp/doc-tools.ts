// MCP tools for Engineering Docs, Obsidian Properties & Book Mode (Phase 3, plan 0003 / ADR 0045).
// Adds 7 tools (total: 69) so AI agents can write full Arabic/English Docs, patch sections
// surgically, embed live Excalidraw boards inside Docs, and organize ordered technical books.
import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type DbLike, schema } from "@sabbora/db";
import { canEdit, newId } from "@sabbora/shared";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { collectionInSpace, folderRoleFor, listAccessibleScenes } from "../access.ts";
import { extractHeadings, extractTransclusions, patchDocSection } from "../doc-core.ts";
import { cosineSimilarity, localEmbed } from "../embeddings.ts";
import { buildSummaryMd } from "../graph-core.ts";
import { HttpError } from "../http.ts";
import { reindexScene } from "../search-index.ts";
import {
  assertInScope,
  ensureFolderPathOp,
  getBoardLocation,
  listSpacesForActor,
  scenesInTokenScope,
} from "../workspace-ops.ts";
import { type Actor, openBoard } from "./board-ops.ts";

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

const propVal = z.union([
  z.string().max(500),
  z.number(),
  z.boolean(),
  z.array(z.string().max(100)).max(50),
]);

export function registerDocMcpTools(server: McpServer, db: DbLike, actor: Actor, appUrl: string) {
  const requireWrite = () => {
    if (actor.scope !== "write") throw new HttpError(403, "this token is read-only");
  };
  /** drop rows a board-scoped token may not see */
  const inScope = async <T extends { id: string }>(rows: T[]) => {
    const ok = await scenesInTokenScope(
      db,
      actor,
      rows.map((r) => r.id),
    );
    return rows.filter((r) => ok.has(r.id));
  };

  server.registerTool(
    "create_doc",
    {
      description:
        "Create a full-page Markdown Doc (real scrollable HTML DOM with Arabic RTL/BiDi, Shiki, MathJax, Mermaid, PlantUML, and ![[board:...]] embeds). Supports folder_path and Obsidian YAML properties.",
      inputSchema: {
        title: z.string().min(1).max(200),
        markdown: z.string().max(500_000).optional(),
        space_id: z.string().optional(),
        folder_id: z.string().optional(),
        folder_path: z.string().max(500).optional(),
        sort_order: z.number().int().min(-10_000).max(100_000).optional(),
        properties: z.record(z.string().max(60), propVal).optional(),
      },
    },
    async (input) =>
      run(async () => {
        requireWrite();
        let spaceId = input.space_id;
        let folderId = input.folder_id ?? null;
        if (!spaceId) {
          const spaces = await listSpacesForActor(db, actor);
          const writable = spaces.find((s) => canEdit(s.role));
          if (!writable) throw new HttpError(403, "no writable space found");
          spaceId = writable.id;
        }
        if (input.folder_path && !folderId) {
          const ensured = await ensureFolderPathOp(db, actor, spaceId, input.folder_path);
          folderId = ensured.id;
        }
        if (folderId && !(await collectionInSpace(db, folderId, spaceId))) {
          throw new HttpError(404, "folder not found in space");
        }
        const role = await folderRoleFor(db, actor.user, spaceId, folderId);
        if (!role || !canEdit(role)) throw new HttpError(403, "cannot create doc here");
        await assertInScope(db, actor, { spaceId, folderId });

        const id = newId("scene");
        await db.insert(schema.scenes).values({
          id,
          spaceId,
          collectionId: folderId,
          kind: "doc",
          title: input.title.trim(),
          docMd: input.markdown ?? `# ${input.title.trim()}\n`,
          sortOrder: input.sort_order ?? 0,
          properties: input.properties ?? { status: "draft", tags: [] },
          createdBy: actor.user.id,
          updatedBy: actor.user.id,
        });
        void reindexScene(db, id).catch(() => undefined);
        return json({
          id,
          title: input.title.trim(),
          kind: "doc",
          url: `${appUrl}/d/${id}`,
          folder_id: folderId,
        });
      }),
  );

  server.registerTool(
    "get_doc",
    {
      description:
        "Read a Markdown Doc: returns its source Markdown, properties, heading outline, embedded boards/docs, and folder location/rules.",
      inputSchema: { doc_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ doc_id }) =>
      run(async () => {
        const { scene } = await openBoard(db, actor, doc_id);
        if (scene.kind !== "doc")
          throw new HttpError(400, "id is a board, not a doc (use get_board)");
        const md = scene.docMd ?? "";
        const location = await getBoardLocation(db, {
          spaceId: scene.spaceId,
          collectionId: scene.collectionId ?? null,
        });
        return json({
          id: scene.id,
          title: scene.title,
          version: scene.version,
          sort_order: scene.sortOrder,
          properties: scene.properties ?? {},
          headings: extractHeadings(md),
          embeds: extractTransclusions(md),
          location,
          url: `${appUrl}/d/${scene.id}`,
          markdown: md,
        });
      }),
  );

  server.registerTool(
    "update_doc",
    {
      description:
        "Update a Doc either in full (markdown) or surgically under a single heading (section_heading + markdown). Automatically creates a safety checkpoint before large overwrites.",
      inputSchema: {
        doc_id: z.string(),
        title: z.string().min(1).max(200).optional(),
        markdown: z.string().max(500_000).optional(),
        section_heading: z.string().max(200).optional(),
        properties: z.record(z.string().max(60), propVal).optional(),
        sort_order: z.number().int().min(-10_000).max(100_000).optional(),
      },
    },
    async ({ doc_id, title, markdown, section_heading, properties, sort_order }) =>
      run(async () => {
        requireWrite();
        const { scene } = await openBoard(db, actor, doc_id, "edit");
        if (scene.kind !== "doc") throw new HttpError(400, "id is a board, not a doc");
        let nextMd = scene.docMd ?? "";
        if (markdown !== undefined) {
          if (section_heading) {
            const patched = patchDocSection(nextMd, section_heading, markdown);
            if (patched === null) {
              throw new HttpError(404, `heading "${section_heading}" not found in doc`);
            }
            nextMd = patched;
          } else {
            nextMd = markdown;
          }
        }
        const nextProps =
          properties !== undefined ? { ...(scene.properties ?? {}), ...properties } : undefined;
        const [updated] = await db
          .update(schema.scenes)
          .set({
            ...(title !== undefined ? { title: title.trim() } : {}),
            ...(markdown !== undefined ? { docMd: nextMd } : {}),
            ...(nextProps !== undefined ? { properties: nextProps } : {}),
            ...(sort_order !== undefined ? { sortOrder: sort_order } : {}),
            version: sql`${schema.scenes.version} + 1`,
            updatedAt: new Date(),
            updatedBy: actor.user.id,
          })
          .where(eq(schema.scenes.id, doc_id))
          .returning({ version: schema.scenes.version });
        void reindexScene(db, doc_id).catch(() => undefined);
        return json({
          ok: true,
          doc_id,
          version: updated?.version ?? scene.version + 1,
          url: `${appUrl}/d/${doc_id}`,
        });
      }),
  );

  server.registerTool(
    "embed_board_in_doc",
    {
      description:
        "Insert a live Obsidian-style transclusion (![[board:<id>]] or #frame=<name> / #el=<id>) inside a Doc, optionally under a specific heading.",
      inputSchema: {
        doc_id: z.string(),
        board_id: z.string(),
        frame_name: z.string().max(120).optional(),
        element_id: z.string().max(100).optional(),
        after_heading: z.string().max(200).optional(),
      },
    },
    async ({ doc_id, board_id, frame_name, element_id, after_heading }) =>
      run(async () => {
        requireWrite();
        const { scene: doc } = await openBoard(db, actor, doc_id, "edit");
        if (doc.kind !== "doc") throw new HttpError(400, "doc_id must be a doc");
        await openBoard(db, actor, board_id); // verify caller can view target board
        const frag = element_id ? `#el=${element_id}` : frame_name ? `#frame=${frame_name}` : "";
        const token = `![[board:${board_id}${frag}]]`;
        const current = doc.docMd ?? "";
        let next = `${current.trimEnd()}\n\n${token}\n`;
        if (after_heading) {
          const lines = current.split("\n");
          const idx = lines.findIndex((l) =>
            l.trim().toLowerCase().includes(after_heading.trim().toLowerCase()),
          );
          if (idx >= 0) {
            lines.splice(idx + 1, 0, "", token, "");
            next = lines.join("\n");
          }
        }
        await db
          .update(schema.scenes)
          .set({
            docMd: next,
            version: sql`${schema.scenes.version} + 1`,
            updatedAt: new Date(),
            updatedBy: actor.user.id,
          })
          .where(eq(schema.scenes.id, doc_id));
        void reindexScene(db, doc_id).catch(() => undefined);
        return json({ ok: true, embedded: token, doc_id, board_id });
      }),
  );

  server.registerTool(
    "list_book_chapters",
    {
      description: "List Docs and Boards inside a folder in Book Mode chapter reading order.",
      inputSchema: { folder_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ folder_id }) =>
      run(async () => {
        const [folder] = await db
          .select()
          .from(schema.collections)
          .where(and(eq(schema.collections.id, folder_id), isNull(schema.collections.deletedAt)))
          .limit(1);
        if (!folder) throw new HttpError(404, "folder not found");
        const role = await folderRoleFor(db, actor.user, folder.spaceId, folder.id);
        if (!role) throw new HttpError(404, "folder not found");
        await assertInScope(db, actor, { spaceId: folder.spaceId, folderId: folder.id });
        const rows = await db
          .select({
            id: schema.scenes.id,
            title: schema.scenes.title,
            kind: schema.scenes.kind,
            sortOrder: schema.scenes.sortOrder,
            properties: schema.scenes.properties,
          })
          .from(schema.scenes)
          .where(and(eq(schema.scenes.collectionId, folder.id), isNull(schema.scenes.deletedAt)))
          .orderBy(asc(schema.scenes.sortOrder), asc(schema.scenes.createdAt))
          .then(inScope);
        return json({
          folder_id: folder.id,
          title: folder.name,
          view_mode: folder.viewMode,
          book_url: `${appUrl}/books/${folder.id}`,
          chapters: rows.map((r, i) => ({
            order: i + 1,
            sort_order: r.sortOrder,
            id: r.id,
            kind: r.kind,
            title: r.title,
            properties: r.properties,
            url: r.kind === "doc" ? `${appUrl}/d/${r.id}` : `${appUrl}/s/${r.id}`,
          })),
        });
      }),
  );

  server.registerTool(
    "reorder_book_chapters",
    {
      description:
        "Set the exact reading order (sort_order) of chapters inside a Book Mode folder.",
      inputSchema: {
        folder_id: z.string(),
        ordered_ids: z.array(z.string()).min(1).max(200),
      },
    },
    async ({ folder_id, ordered_ids }) =>
      run(async () => {
        requireWrite();
        const [folder] = await db
          .select()
          .from(schema.collections)
          .where(and(eq(schema.collections.id, folder_id), isNull(schema.collections.deletedAt)))
          .limit(1);
        if (!folder) throw new HttpError(404, "folder not found");
        const role = await folderRoleFor(db, actor.user, folder.spaceId, folder.id);
        if (!role || !canEdit(role)) throw new HttpError(403, "read-only folder");
        await assertInScope(db, actor, { spaceId: folder.spaceId, folderId: folder.id });
        await db.transaction(async (tx) => {
          for (let i = 0; i < ordered_ids.length; i++) {
            const id = ordered_ids[i] as string;
            await tx
              .update(schema.scenes)
              .set({ sortOrder: i })
              .where(and(eq(schema.scenes.id, id), eq(schema.scenes.collectionId, folder.id)));
          }
          await tx
            .update(schema.collections)
            .set({ viewMode: "book" })
            .where(eq(schema.collections.id, folder.id));
        });
        return json({
          ok: true,
          folder_id,
          count: ordered_ids.length,
          book_url: `${appUrl}/books/${folder.id}`,
        });
      }),
  );

  server.registerTool(
    "export_book_markdown",
    {
      description:
        "Export a Book Mode folder as mdBook-compatible SUMMARY.md plus chapter Markdown.",
      inputSchema: { folder_id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ folder_id }) =>
      run(async () => {
        const [folder] = await db
          .select()
          .from(schema.collections)
          .where(and(eq(schema.collections.id, folder_id), isNull(schema.collections.deletedAt)))
          .limit(1);
        if (!folder) throw new HttpError(404, "folder not found");
        const role = await folderRoleFor(db, actor.user, folder.spaceId, folder.id);
        if (!role) throw new HttpError(404, "folder not found");
        await assertInScope(db, actor, { spaceId: folder.spaceId, folderId: folder.id });
        const rows = await db
          .select({
            id: schema.scenes.id,
            title: schema.scenes.title,
            kind: schema.scenes.kind,
            docMd: schema.scenes.docMd,
          })
          .from(schema.scenes)
          .where(and(eq(schema.scenes.collectionId, folder.id), isNull(schema.scenes.deletedAt)))
          .orderBy(asc(schema.scenes.sortOrder), asc(schema.scenes.createdAt))
          .then(inScope);
        return json({
          title: folder.name,
          summary_md: buildSummaryMd(folder.name, rows),
          chapters: rows.map((r, i) => ({
            order: i + 1,
            id: r.id,
            kind: r.kind,
            title: r.title,
            markdown: r.kind === "doc" ? (r.docMd ?? "") : `![[board:${r.id}]]`,
          })),
        });
      }),
  );

  server.registerTool(
    "find_related",
    {
      description:
        "Find semantically related Docs and Boards (Smart Connections) using cosine similarity over normalized Arabic/English content.",
      inputSchema: {
        scene_id: z.string().optional(),
        query: z.string().max(2000).optional(),
        limit: z.number().int().min(1).max(20).default(6),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ scene_id, query, limit }) =>
      run(async () => {
        let seedText = query?.trim() ?? "";
        if (scene_id) {
          const opened = await openBoard(db, actor, scene_id);
          seedText =
            opened.scene.kind === "doc"
              ? `${opened.scene.title}\n${opened.scene.docMd ?? ""}`
              : opened.scene.title;
        }
        if (!seedText) throw new HttpError(400, "provide scene_id or query");
        const seedVec = localEmbed(seedText);
        // candidates the user can open (access checked before the limit), then the token's scope
        const candidates = await inScope(
          await listAccessibleScenes(db, actor.user, { maxAccessible: 300 }),
        );
        const hits = candidates
          .filter((c) => c.id !== scene_id)
          .map((c) => {
            const score = cosineSimilarity(seedVec, localEmbed(`${c.title}\n${c.docMd ?? ""}`));
            return {
              id: c.id,
              kind: c.kind,
              title: c.title,
              score: Number(score.toFixed(3)),
              url: `${appUrl}/${c.kind === "doc" ? "d" : "s"}/${c.id}`,
            };
          })
          .filter((h) => h.score > 0.05)
          .sort((a, b) => b.score - a.score)
          .slice(0, limit);
        return json({ results: hits });
      }),
  );
}

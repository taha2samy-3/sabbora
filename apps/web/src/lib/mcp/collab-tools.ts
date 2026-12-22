// MCP tools for comments and slides (plan 0001 steps 2–3): the AI reads review threads, answers
// them (marked as written by AI), resolves them, and orders a board's frames as a presentation.
import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DbLike } from "@sabbora/db";
import { z } from "zod";
import { createThread, listThreads, MAX_COMMENT_LENGTH, reply, updateThread } from "../comments.ts";
import { HttpError } from "../http.ts";
import { orderFrames, slideNumber } from "../slides.ts";
import { type Actor, liveElements, mutateBoard, openBoard } from "./board-ops.ts";
import { bump, type El } from "./elements.ts";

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

const slideOf = (f: El) => slideNumber(f as Parameters<typeof slideNumber>[0]);
const slideOrder = (frames: El[]) =>
  orderFrames(frames as (El & { x: number; y: number })[]) as El[];

export function registerCollabMcpTools(server: McpServer, db: DbLike, actor: Actor) {
  const asCommenter = async (boardId: string) => {
    const access = await openBoard(db, actor, boardId, "comment");
    return { id: actor.user.id, role: access.role };
  };

  server.registerTool(
    "list_comments",
    {
      description:
        "Review comments on a board: threads pinned to an element or a spot, each with its messages (author, time, @mentions). Open threads by default.",
      inputSchema: {
        board_id: z.string(),
        include_resolved: z.boolean().optional(),
      },
    },
    async (a) =>
      run(async () => {
        await openBoard(db, actor, a.board_id, "view");
        const threads = await listThreads(db, a.board_id, actor.user.id, {
          includeResolved: a.include_resolved ?? false,
        });
        return json({
          threads: threads.map((t) => ({
            id: t.id,
            element_id: t.elementId,
            at: { x: Math.round(t.x), y: Math.round(t.y) },
            resolved: t.resolved,
            messages: t.comments.map((c) => ({
              id: c.id,
              author: c.author.name,
              by_ai: c.viaAi,
              at: c.createdAt,
              text: c.body,
              mentions: c.mentions.map((m) => m.name),
            })),
          })),
        });
      }),
  );

  server.registerTool(
    "add_comment",
    {
      description:
        "Start a comment thread on a board, pinned to an element (it follows the element) or to a spot. Shown as written by AI on your behalf.",
      inputSchema: {
        board_id: z.string(),
        text: z.string().min(1).max(MAX_COMMENT_LENGTH),
        element_id: z.string().optional(),
        x: z.number().optional().describe("scene x of the pin when there is no element"),
        y: z.number().optional(),
      },
    },
    async (a) =>
      run(async () => {
        const who = await asCommenter(a.board_id);
        let x = a.x ?? 0;
        let y = a.y ?? 0;
        if (a.element_id) {
          const access = await openBoard(db, actor, a.board_id, "view");
          const el = liveElements(access.scene).find((e) => e.id === a.element_id);
          if (!el) throw new HttpError(404, `element ${a.element_id} not found`);
          // the pin sits on the element's top-right corner
          x = Number(el.width ?? 0);
          y = 0;
        }
        const id = await createThread(
          db,
          who,
          a.board_id,
          { body: a.text, mentions: [], elementId: a.element_id ?? null, x, y },
          true,
        );
        return json({ thread_id: id });
      }),
  );

  server.registerTool(
    "reply_comment",
    {
      description:
        "Reply in a comment thread (reopens it if it was resolved). Shown as written by AI.",
      inputSchema: {
        board_id: z.string(),
        thread_id: z.string(),
        text: z.string().min(1).max(MAX_COMMENT_LENGTH),
      },
    },
    async (a) =>
      run(async () => {
        const who = await asCommenter(a.board_id);
        const id = await reply(
          db,
          who,
          a.board_id,
          a.thread_id,
          { body: a.text, mentions: [] },
          true,
        );
        return json({ comment_id: id });
      }),
  );

  server.registerTool(
    "resolve_comment",
    {
      description:
        "Resolve (or reopen with resolved=false) a comment thread. Editors resolve any thread; commenters only their own.",
      inputSchema: {
        board_id: z.string(),
        thread_id: z.string(),
        resolved: z.boolean().optional(),
      },
    },
    async (a) =>
      run(async () => {
        const who = await asCommenter(a.board_id);
        await updateThread(db, who, a.board_id, a.thread_id, { resolved: a.resolved ?? true });
        return json({ thread_id: a.thread_id, resolved: a.resolved ?? true });
      }),
  );

  server.registerTool(
    "list_slides",
    {
      description:
        "The board's presentation: its frames in slide order, with names, boxes and how many elements each holds.",
      inputSchema: { board_id: z.string() },
    },
    async (a) =>
      run(async () => {
        const access = await openBoard(db, actor, a.board_id, "view");
        const live = liveElements(access.scene);
        const frames = slideOrder(live.filter((e) => e.type === "frame"));
        return json({
          slides: frames.map((f, i) => ({
            slide: i + 1,
            id: f.id,
            name: (f.name as string | null) ?? null,
            x: Math.round(Number(f.x)),
            y: Math.round(Number(f.y)),
            width: Math.round(Number(f.width)),
            height: Math.round(Number(f.height)),
            elements: live.filter((e) => e.frameId === f.id).length,
          })),
        });
      }),
  );

  server.registerTool(
    "reorder_slides",
    {
      description:
        "Set the presentation order: frame ids, first slide first. Frames left out keep their place after the listed ones.",
      inputSchema: {
        board_id: z.string(),
        frame_ids: z.array(z.string()).min(1).max(500),
      },
    },
    async (a) =>
      run(async () =>
        json(
          await mutateBoard(db, actor, a.board_id, "reorder_slides", async ({ live }) => {
            const frames = slideOrder(live.filter((e) => e.type === "frame"));
            const byId = new Map(frames.map((f) => [f.id, f]));
            const missing = a.frame_ids.filter((id) => !byId.has(id));
            if (missing.length)
              throw new HttpError(404, `not frames on this board: ${missing.join(", ")}`);
            const listed = new Set(a.frame_ids);
            const order = [
              ...a.frame_ids,
              ...frames.map((f) => f.id).filter((id) => !listed.has(id)),
            ];
            const changed: El[] = [];
            order.forEach((id, i) => {
              const f = byId.get(id) as El;
              if (slideOf(f) === i) return;
              const cd = (f.customData ?? {}) as { sabbora?: Record<string, unknown> };
              changed.push(
                bump(f, { customData: { ...cd, sabbora: { ...(cd.sabbora ?? {}), slide: i } } }),
              );
            });
            return {
              changed,
              result: {
                slides: order.map((id, i) => ({
                  slide: i + 1,
                  id,
                  name: byId.get(id)?.name ?? null,
                })),
              },
            };
          }),
        ),
      ),
  );
}

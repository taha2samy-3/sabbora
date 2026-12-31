// Board comments (P3.4, plan 0001 step 2): threads pinned to a spot or an element, with replies,
// @mentions and resolve. Used by the API routes and the MCP tools, so both follow the same rules:
// - comment rights (commenter and up) start threads and reply;
// - people edit and delete their own messages; editors may delete anyone's;
// - commenters resolve threads they started, editors resolve any;
// - a whole thread is deleted by an editor, or by a commenter when every message in it is theirs.
import { type DbLike, schema } from "@sabbora/db";
import { canComment, canEdit, newId, type Role } from "@sabbora/shared";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { canDeleteThread } from "./comment-rules.ts";
import { HttpError } from "./http.ts";
import { boardEvent } from "./live-events.ts";
import { emitNotifications, newMentionsOnEdit, replyRecipients } from "./mentions.ts";

export const MAX_COMMENT_LENGTH = 4000;
export const MAX_THREADS_PER_SCENE = 2000;
export const MAX_COMMENTS_PER_THREAD = 500;

const elementId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const body = z.string().trim().min(1).max(MAX_COMMENT_LENGTH);
const mentions = z.array(z.string().max(64)).max(50).default([]);
const coord = z.number().finite().min(-1e7).max(1e7);

export const createThreadSchema = z.object({
  body,
  mentions,
  elementId: elementId.nullable().default(null),
  x: coord.default(0),
  y: coord.default(0),
});
export const replySchema = z.object({ body, mentions });
export const editCommentSchema = z.object({ body, mentions });
export const threadPatchSchema = z
  .object({
    resolved: z.boolean().optional(),
    elementId: elementId.nullable().optional(),
    x: coord.optional(),
    y: coord.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "nothing to update");

export type CommentDto = {
  id: string;
  body: string;
  author: { id: string | null; name: string; avatarUrl: string | null };
  mentions: { id: string; name: string }[];
  viaAi: boolean;
  createdAt: string;
  editedAt: string | null;
  mine: boolean;
};
export type ThreadDto = {
  id: string;
  elementId: string | null;
  x: number;
  y: number;
  resolved: boolean;
  resolvedBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** the viewer started it (commenters resolve their own threads) */
  mine: boolean;
  comments: CommentDto[];
};

type Actor = { id: string; role: Role };

async function people(db: DbLike, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return new Map<string, { name: string; avatarUrl: string | null }>();
  const rows = await db
    .select({ id: schema.users.id, name: schema.users.name, avatarUrl: schema.users.avatarUrl })
    .from(schema.users)
    .where(inArray(schema.users.id, wanted));
  return new Map(rows.map((r) => [r.id, { name: r.name, avatarUrl: r.avatarUrl }]));
}

/** mentioned ids that are real people (unknown ids are dropped) */
async function realPeople(db: DbLike, ids: string[]) {
  const found = await people(db, ids);
  return [...found.keys()];
}

/** all threads of a board, newest activity first, with their messages oldest first */
export async function listThreads(
  db: DbLike,
  sceneId: string,
  viewerId: string,
  opts: { includeResolved?: boolean } = {},
): Promise<ThreadDto[]> {
  const threads = await db
    .select()
    .from(schema.commentThreads)
    .where(eq(schema.commentThreads.sceneId, sceneId))
    .orderBy(desc(schema.commentThreads.updatedAt));
  const shown = opts.includeResolved === false ? threads.filter((t) => !t.resolvedAt) : threads;
  if (!shown.length) return [];
  const msgs = await db
    .select()
    .from(schema.comments)
    .where(
      inArray(
        schema.comments.threadId,
        shown.map((t) => t.id),
      ),
    )
    .orderBy(asc(schema.comments.createdAt));
  const who = await people(db, [
    ...msgs.flatMap((m) => [m.authorId, ...m.mentions]),
    ...shown.map((t) => t.resolvedBy),
  ]);
  const byThread = new Map<string, CommentDto[]>();
  for (const m of msgs) {
    const a = m.authorId ? who.get(m.authorId) : undefined;
    const list = byThread.get(m.threadId) ?? [];
    list.push({
      id: m.id,
      body: m.body,
      author: { id: m.authorId, name: a?.name ?? "Former member", avatarUrl: a?.avatarUrl ?? null },
      mentions: m.mentions
        .filter((id) => who.has(id))
        .map((id) => ({ id, name: who.get(id)?.name ?? "" })),
      viaAi: m.viaAi,
      createdAt: m.createdAt.toISOString(),
      editedAt: m.editedAt?.toISOString() ?? null,
      mine: m.authorId === viewerId,
    });
    byThread.set(m.threadId, list);
  }
  return shown
    .map((t) => ({
      id: t.id,
      elementId: t.elementId,
      x: t.x,
      y: t.y,
      resolved: !!t.resolvedAt,
      resolvedBy: t.resolvedBy ? (who.get(t.resolvedBy)?.name ?? null) : null,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      mine: t.createdBy === viewerId,
      comments: byThread.get(t.id) ?? [],
    }))
    .filter((t) => t.comments.length > 0);
}

const needComment = (actor: Actor) => {
  if (!canComment(actor.role)) throw new HttpError(403, "you can't comment on this board");
};

export async function createThread(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  input: z.infer<typeof createThreadSchema>,
  viaAi = false,
) {
  needComment(actor);
  const [{ n } = { n: 0 }] = await db
    .select({ n: count() })
    .from(schema.commentThreads)
    .where(eq(schema.commentThreads.sceneId, sceneId));
  if (n >= MAX_THREADS_PER_SCENE) throw new HttpError(409, "too many comments on this board");
  const threadId = newId("commentThread");
  const mentioned = await realPeople(db, input.mentions);
  await db.transaction(async (tx) => {
    await tx.insert(schema.commentThreads).values({
      id: threadId,
      sceneId,
      elementId: input.elementId,
      x: input.x,
      y: input.y,
      createdBy: actor.id,
    });
    await tx.insert(schema.comments).values({
      id: newId("comment"),
      threadId,
      body: input.body,
      mentions: mentioned,
      viaAi,
      authorId: actor.id,
    });
  });
  void boardEvent(sceneId, "comments");
  if (mentioned.length) {
    void emitNotifications(db, {
      recipientIds: mentioned,
      actorId: actor.id,
      sceneId,
      kind: "mention_comment",
      title: "Mentioned you in a comment",
      body: input.body,
      url: `/s/${sceneId}?thread=${threadId}`,
    }).catch(() => undefined);
  }
  return threadId;
}

async function threadOf(db: DbLike, sceneId: string, threadId: string) {
  const [t] = await db
    .select()
    .from(schema.commentThreads)
    .where(and(eq(schema.commentThreads.id, threadId), eq(schema.commentThreads.sceneId, sceneId)));
  if (!t) throw new HttpError(404, "comment not found");
  return t;
}

export async function reply(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  threadId: string,
  input: z.infer<typeof replySchema>,
  viaAi = false,
) {
  needComment(actor);
  await threadOf(db, sceneId, threadId);
  const [{ n } = { n: 0 }] = await db
    .select({ n: count() })
    .from(schema.comments)
    .where(eq(schema.comments.threadId, threadId));
  if (n >= MAX_COMMENTS_PER_THREAD) throw new HttpError(409, "this thread is full");
  const id = newId("comment");
  const mentioned = await realPeople(db, input.mentions);
  await db.insert(schema.comments).values({
    id,
    threadId,
    body: input.body,
    mentions: mentioned,
    viaAi,
    authorId: actor.id,
  });
  // a reply reopens a resolved thread, like most review tools
  await db
    .update(schema.commentThreads)
    .set({ updatedAt: new Date(), resolvedAt: null, resolvedBy: null })
    .where(eq(schema.commentThreads.id, threadId));
  void boardEvent(sceneId, "comments");
  if (mentioned.length) {
    void emitNotifications(db, {
      recipientIds: mentioned,
      actorId: actor.id,
      sceneId,
      kind: "mention_comment",
      title: "Mentioned you in a reply",
      body: input.body,
      url: `/s/${sceneId}?thread=${threadId}`,
    }).catch(() => undefined);
  }
  // everyone who already wrote in the thread hears about the reply (not the replier)
  const participants = await db
    .selectDistinct({ id: schema.comments.authorId })
    .from(schema.comments)
    .where(eq(schema.comments.threadId, threadId));
  const followers = replyRecipients(
    participants.flatMap((p) => (p.id ? [p.id] : [])),
    mentioned,
    actor.id,
  );
  if (followers.length) {
    void emitNotifications(db, {
      recipientIds: followers,
      actorId: actor.id,
      sceneId,
      kind: "comment_reply",
      title: "Replied in a thread you're in",
      body: input.body,
      url: `/s/${sceneId}?thread=${threadId}`,
    }).catch(() => undefined);
  }
  return id;
}

export async function updateThread(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  threadId: string,
  patch: z.infer<typeof threadPatchSchema>,
) {
  needComment(actor);
  const t = await threadOf(db, sceneId, threadId);
  if (!canEdit(actor.role) && t.createdBy !== actor.id)
    throw new HttpError(403, "only editors or the person who started it can change this thread");
  const set: Partial<typeof schema.commentThreads.$inferInsert> = {};
  if (patch.resolved !== undefined) {
    set.resolvedAt = patch.resolved ? new Date() : null;
    set.resolvedBy = patch.resolved ? actor.id : null;
  }
  if (patch.elementId !== undefined) set.elementId = patch.elementId;
  if (patch.x !== undefined) set.x = patch.x;
  if (patch.y !== undefined) set.y = patch.y;
  await db.update(schema.commentThreads).set(set).where(eq(schema.commentThreads.id, threadId));
  void boardEvent(sceneId, "comments");
}

/** delete a thread with all its messages (they cascade) */
export async function deleteThread(db: DbLike, actor: Actor, sceneId: string, threadId: string) {
  needComment(actor);
  await threadOf(db, sceneId, threadId);
  const authors = await db
    .select({ a: schema.comments.authorId })
    .from(schema.comments)
    .where(eq(schema.comments.threadId, threadId));
  if (
    !canDeleteThread(
      { id: actor.id, editor: canEdit(actor.role) },
      authors.map((r) => r.a),
    )
  )
    throw new HttpError(403, "only editors can delete a thread with other people's replies");
  await db.delete(schema.commentThreads).where(eq(schema.commentThreads.id, threadId));
  void boardEvent(sceneId, "comments");
}

async function commentOf(db: DbLike, sceneId: string, commentId: string) {
  const [row] = await db
    .select({ c: schema.comments, t: schema.commentThreads })
    .from(schema.comments)
    .innerJoin(schema.commentThreads, eq(schema.comments.threadId, schema.commentThreads.id))
    .where(and(eq(schema.comments.id, commentId), eq(schema.commentThreads.sceneId, sceneId)));
  if (!row) throw new HttpError(404, "comment not found");
  return row;
}

export async function editComment(
  db: DbLike,
  actor: Actor,
  sceneId: string,
  commentId: string,
  input: z.infer<typeof editCommentSchema>,
) {
  needComment(actor);
  const { c } = await commentOf(db, sceneId, commentId);
  if (c.authorId !== actor.id) throw new HttpError(403, "you can only edit your own comments");
  const mentioned = await realPeople(db, input.mentions);
  await db
    .update(schema.comments)
    .set({ body: input.body, mentions: mentioned, editedAt: new Date() })
    .where(eq(schema.comments.id, commentId));
  void boardEvent(sceneId, "comments");
  const added = newMentionsOnEdit(c.mentions ?? [], mentioned);
  if (added.length) {
    void emitNotifications(db, {
      recipientIds: added,
      actorId: actor.id,
      sceneId,
      kind: "mention_comment",
      title: "Mentioned you in a comment",
      body: input.body,
      url: `/s/${sceneId}?thread=${c.threadId}`,
    }).catch(() => undefined);
  }
}

/** deleting the last message of a thread deletes the thread */
export async function deleteComment(db: DbLike, actor: Actor, sceneId: string, commentId: string) {
  needComment(actor);
  const { c, t } = await commentOf(db, sceneId, commentId);
  if (c.authorId !== actor.id && !canEdit(actor.role))
    throw new HttpError(403, "you can only delete your own comments");
  await db.transaction(async (tx) => {
    await tx.delete(schema.comments).where(eq(schema.comments.id, commentId));
    const [{ n } = { n: 0 }] = await tx
      .select({ n: count() })
      .from(schema.comments)
      .where(eq(schema.comments.threadId, t.id));
    if (n === 0) await tx.delete(schema.commentThreads).where(eq(schema.commentThreads.id, t.id));
  });
  void boardEvent(sceneId, "comments");
}

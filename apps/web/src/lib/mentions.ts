// Mention extraction from Markdown ([@Name](/u/usr_...)) and safe in-app notification emission.
import { type DbLike, schema } from "@sabbora/db";
import { sceneAccess } from "@sabbora/db/access";
import { newId } from "@sabbora/shared";
import { inArray } from "drizzle-orm";
import { getEnv } from "./env.ts";

const USER_LINK_RE = /\/u\/(usr_[0-9a-z]{20})\b/g;

/** Extract unique Sabbora user IDs referenced via `/u/usr_...` links in Markdown text. */
export function extractMentionUserIds(md: string): string[] {
  const found = new Set<string>();
  for (const match of md.matchAll(USER_LINK_RE)) {
    const id = match[1];
    if (id) found.add(id);
  }
  return [...found];
}

/** Return only user IDs that were newly added between `prevMd` and `nextMd`. */
export function diffNewMentions(prevMd: string, nextMd: string): string[] {
  const before = new Set(extractMentionUserIds(prevMd));
  return extractMentionUserIds(nextMd).filter((id) => !before.has(id));
}

export async function emitNotifications(
  db: DbLike,
  input: {
    recipientIds: string[];
    actorId: string;
    sceneId?: string | null;
    kind: "mention_comment" | "mention_doc" | "system";
    title: string;
    body?: string;
    url: string;
  },
): Promise<number> {
  const targets = [...new Set(input.recipientIds.filter((id) => id && id !== input.actorId))];
  if (!targets.length) return 0;

  // Keep only real active users, and never leak private scene titles/snippets to users without access.
  const existing = await db
    .select({
      id: schema.users.id,
      instanceRole: schema.users.instanceRole,
      status: schema.users.status,
    })
    .from(schema.users)
    .where(inArray(schema.users.id, targets));
  const active = existing.filter((u) => u.status === "active");
  let validIds: string[] = [];
  if (input.sceneId) {
    const maxLinkRole = getEnv().MAX_LINK_ROLE;
    for (const u of active) {
      const access = await sceneAccess(
        db,
        { id: u.id, instanceRole: u.instanceRole },
        input.sceneId,
        maxLinkRole,
      );
      if (access) validIds.push(u.id);
    }
  } else {
    validIds = active.map((u) => u.id);
  }
  if (!validIds.length) return 0;

  const snippet = (input.body ?? "").trim().slice(0, 240);
  await db.insert(schema.notifications).values(
    validIds.map((userId) => ({
      id: newId("notification"),
      userId,
      actorId: input.actorId,
      sceneId: input.sceneId ?? null,
      kind: input.kind,
      title: input.title.slice(0, 200),
      body: snippet,
      url: input.url.slice(0, 500),
    })),
  );
  return validIds.length;
}

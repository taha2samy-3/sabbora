// Who can do what (spec 04 §6.4): space members, folder and board shares, groups, general
// access. The rules live in @sabbora/shared, the loading in @sabbora/db/access (ADR 0030).
import { type DbLike, schema } from "@sabbora/db";
import {
  batchSceneAccess,
  folderRole,
  type Person,
  sceneAccess,
  spaceRole,
} from "@sabbora/db/access";
import { maxRole, type Role } from "@sabbora/shared";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { getEnv } from "./env.ts";

export type { Person };

export const spaceRoleFor = (db: DbLike, person: Person, spaceId: string) =>
  spaceRole(db, person, spaceId);

/** The board and the person's role on it, or null (no access or deleted). */
export const sceneForUser = (db: DbLike, person: Person, sceneId: string) =>
  sceneAccess(db, person, sceneId, getEnv().MAX_LINK_ROLE);

/** Batch effective access check for many boards in constant SQL queries (no N+1). */
export const batchScenesForUser = (db: DbLike, person: Person, sceneIds: readonly string[]) =>
  batchSceneAccess(db, person, sceneIds, getEnv().MAX_LINK_ROLE);

/** Role in a folder of a space: the space's own role, or shares on the folder or above it. */
export async function folderRoleFor(
  db: DbLike,
  person: Person,
  spaceId: string,
  collectionId: string | null,
): Promise<Role | null> {
  const inSpace = await spaceRole(db, person, spaceId);
  if (!collectionId) return inSpace;
  return maxRole(
    inSpace,
    await folderRole(db, person, spaceId, collectionId, getEnv().MAX_LINK_ROLE),
  );
}

export async function collectionInSpace(db: DbLike, collectionId: string, spaceId: string) {
  const [c] = await db
    .select()
    .from(schema.collections)
    .where(
      and(
        eq(schema.collections.id, collectionId),
        eq(schema.collections.spaceId, spaceId),
        isNull(schema.collections.deletedAt),
      ),
    )
    .limit(1);
  return c ?? null;
}

/**
 * Keyset-paginated accessible scene loader: guarantees `limit` applies AFTER effective access
 * checks (never hiding older user docs behind newer inaccessible docs in other spaces).
 */
export async function listAccessibleScenes(
  db: DbLike,
  person: Person,
  opts: {
    kind?: "doc" | "board";
    maxAccessible?: number;
    pageSize?: number;
    maxScanned?: number;
  } = {},
) {
  const maxAccessible = opts.maxAccessible ?? 300;
  const pageSize = opts.pageSize ?? 250;
  const maxScanned = opts.maxScanned ?? 2500;
  const out: {
    id: string;
    kind: string;
    title: string;
    docMd: string | null;
    properties: Record<string, unknown> | null;
    updatedAt: Date;
    role: Role;
  }[] = [];

  let cursor: { updatedAt: Date; id: string } | null = null;
  let scanned = 0;

  while (out.length < maxAccessible && scanned < maxScanned) {
    const conds = [isNull(schema.scenes.deletedAt)];
    if (opts.kind) conds.push(eq(schema.scenes.kind, opts.kind));
    if (cursor) {
      const c = cursor;
      const next = or(
        lt(schema.scenes.updatedAt, c.updatedAt),
        and(eq(schema.scenes.updatedAt, c.updatedAt), lt(schema.scenes.id, c.id)),
      );
      if (next) conds.push(next);
    }

    const batch = await db
      .select({
        id: schema.scenes.id,
        kind: schema.scenes.kind,
        title: schema.scenes.title,
        docMd: schema.scenes.docMd,
        properties: schema.scenes.properties,
        updatedAt: schema.scenes.updatedAt,
      })
      .from(schema.scenes)
      .where(and(...conds))
      .orderBy(desc(schema.scenes.updatedAt), desc(schema.scenes.id))
      .limit(pageSize);

    if (batch.length === 0) break;
    scanned += batch.length;
    const last = batch.at(-1);
    if (last) cursor = { updatedAt: last.updatedAt, id: last.id };

    const accessMap = await batchScenesForUser(
      db,
      person,
      batch.map((r) => r.id),
    );
    for (const r of batch) {
      const hit = accessMap.get(r.id);
      if (!hit) continue;
      out.push({
        id: r.id,
        kind: r.kind,
        title: r.title,
        docMd: r.docMd,
        properties: r.properties,
        updatedAt: r.updatedAt,
        role: hit.role,
      });
      if (out.length >= maxAccessible) break;
    }
    if (batch.length < pageSize) break;
  }
  return out;
}

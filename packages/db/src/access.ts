// Loads what decides someone's role on a board or folder, then asks @sabbora/shared's
// effectiveAccess (spec 04 §6.4). One place for web and realtime (ADR 0030).
import {
  type AccessFacts,
  effectiveAccess,
  expandGroups,
  type Grant,
  maxRole,
  type Role,
} from "@sabbora/shared";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { DbLike } from "./client.ts";
import * as schema from "./schema.ts";

export type Person = { id: string; instanceRole: string };

/** The person's groups, local groups that contain one of them included (one level). */
export async function groupsOf(db: DbLike, userId: string): Promise<string[]> {
  const direct = await db
    .select({ id: schema.groupMembers.groupId })
    .from(schema.groupMembers)
    .innerJoin(schema.groups, eq(schema.groups.id, schema.groupMembers.groupId))
    .where(
      and(
        eq(schema.groupMembers.memberType, "user"),
        eq(schema.groupMembers.memberId, userId),
        isNull(schema.groups.deletedAt),
      ),
    );
  const ids = direct.map((d) => d.id);
  if (!ids.length) return [];
  const containing = await db
    .select({ groupId: schema.groupMembers.groupId, memberGroupId: schema.groupMembers.memberId })
    .from(schema.groupMembers)
    .innerJoin(schema.groups, eq(schema.groups.id, schema.groupMembers.groupId))
    .where(
      and(
        eq(schema.groupMembers.memberType, "group"),
        inArray(schema.groupMembers.memberId, ids),
        isNull(schema.groups.deletedAt),
      ),
    );
  return expandGroups(ids, containing);
}

/** SQL condition "this principal is me or one of my groups" for a share/member table. */
function principalIs(
  cols: { principalType: AnyPgColumn; principalId: AnyPgColumn },
  userId: string,
  groupIds: string[],
) {
  const me = and(eq(cols.principalType, "user"), eq(cols.principalId, userId));
  return groupIds.length
    ? or(me, and(eq(cols.principalType, "group"), inArray(cols.principalId, groupIds)))
    : me;
}

/** A folder and every folder above it (nearest first). */
export async function folderChain(db: DbLike, collectionId: string | null): Promise<string[]> {
  if (!collectionId) return [];
  const rows = await db.execute<{ id: string }>(sql`
    with recursive chain(id, parent_id, depth) as (
      select id, parent_id, 0 from collections where id = ${collectionId} and deleted_at is null
      union all
      select c.id, c.parent_id, chain.depth + 1 from collections c
        join chain on c.id = chain.parent_id
        where chain.depth < 50 and c.deleted_at is null
    ) select id from chain order by depth`);
  return rows.map((r) => r.id);
}

const grant = (r: { principalType: Grant["principalType"]; principalId: string; role: Role }) => ({
  principalType: r.principalType,
  principalId: r.principalId,
  role: r.role,
});

async function facts(
  db: DbLike,
  person: Person,
  where: {
    spaceId: string;
    folders: string[];
    sceneId?: string;
    generalAccess?: AccessFacts["generalAccess"];
  },
  maxLinkRole: Role,
  groupIds?: string[],
): Promise<AccessFacts> {
  const groups = groupIds ?? (await groupsOf(db, person.id));
  const [space, folders, board] = await Promise.all([
    db
      .select()
      .from(schema.spaceMembers)
      .innerJoin(schema.spaces, eq(schema.spaces.id, schema.spaceMembers.spaceId))
      .where(
        and(
          eq(schema.spaceMembers.spaceId, where.spaceId),
          isNull(schema.spaces.deletedAt),
          principalIs(schema.spaceMembers, person.id, groups),
        ),
      )
      .then((rows) => rows.map((r) => grant(r.space_members))),
    where.folders.length
      ? db
          .select()
          .from(schema.collectionShares)
          .where(
            and(
              inArray(schema.collectionShares.collectionId, where.folders),
              principalIs(schema.collectionShares, person.id, groups),
            ),
          )
          .then((rows) => rows.map(grant))
      : Promise.resolve([]),
    where.sceneId
      ? db
          .select()
          .from(schema.sceneShares)
          .where(
            and(
              eq(schema.sceneShares.sceneId, where.sceneId),
              principalIs(schema.sceneShares, person.id, groups),
            ),
          )
          .then((rows) => rows.map((r) => ({ ...grant(r), expiresAt: r.expiresAt })))
      : Promise.resolve([]),
  ]);
  return {
    userId: person.id,
    isGuest: person.instanceRole === "guest",
    groupIds: groups,
    space,
    folders,
    board,
    generalAccess: where.generalAccess ?? "restricted",
    maxLinkRole,
    now: new Date(),
  };
}

/** The board and the person's role on it, or null when they have none (or it is deleted). */
export async function sceneAccess(db: DbLike, person: Person, sceneId: string, maxLinkRole: Role) {
  const [scene] = await db
    .select()
    .from(schema.scenes)
    .where(and(eq(schema.scenes.id, sceneId), isNull(schema.scenes.deletedAt)))
    .limit(1);
  if (!scene) return null;
  const f = await facts(
    db,
    person,
    {
      spaceId: scene.spaceId,
      folders: await folderChain(db, scene.collectionId),
      sceneId,
      generalAccess: scene.generalAccess,
    },
    maxLinkRole,
  );
  const got = effectiveAccess(f);
  return got ? { scene, role: got.role, via: got.via } : null;
}

/** Role on a folder: its space's members plus shares on it and the folders above. */
export async function folderRole(
  db: DbLike,
  person: Person,
  spaceId: string,
  collectionId: string,
  maxLinkRole: Role,
): Promise<Role | null> {
  const chain = await folderChain(db, collectionId);
  if (!chain.length) return null;
  return (
    effectiveAccess(await facts(db, person, { spaceId, folders: chain }, maxLinkRole))?.role ?? null
  );
}

/** Role on a whole space: direct membership or through a group. */
export async function spaceRole(db: DbLike, person: Person, spaceId: string): Promise<Role | null> {
  const f = await facts(db, person, { spaceId, folders: [] }, "viewer");
  return maxRole(...f.space.map((g) => g.role));
}

/**
 * Computes effective access for many boards in a constant number of SQL queries (no N+1).
 * Used by MCP `list_boards` and search so listing 50–150 boards takes ~5 queries instead of ~750.
 */
export async function batchSceneAccess(
  db: DbLike,
  person: Person,
  sceneIds: readonly string[],
  maxLinkRole: Role,
): Promise<Map<string, { role: Role; via: string }>> {
  const result = new Map<string, { role: Role; via: string }>();
  if (!sceneIds.length) return result;
  const uniqueIds = [...new Set(sceneIds)];
  const [groupIds, scenesRows] = await Promise.all([
    groupsOf(db, person.id),
    db
      .select({
        id: schema.scenes.id,
        spaceId: schema.scenes.spaceId,
        collectionId: schema.scenes.collectionId,
        generalAccess: schema.scenes.generalAccess,
      })
      .from(schema.scenes)
      .where(and(inArray(schema.scenes.id, uniqueIds), isNull(schema.scenes.deletedAt))),
  ]);
  if (!scenesRows.length) return result;

  const spaceIds = [...new Set(scenesRows.map((s) => s.spaceId))];
  const startFolderIds = [
    ...new Set(scenesRows.map((s) => s.collectionId).filter((x): x is string => Boolean(x))),
  ];

  // Fetch all ancestor chains for every referenced folder in one recursive query
  const parentMap = new Map<string, string | null>();
  if (startFolderIds.length) {
    const startList = sql.join(
      startFolderIds.map((id) => sql`${id}`),
      sql`, `,
    );
    const chainRows = await db.execute<{ id: string; parent_id: string | null }>(sql`
      with recursive chain(id, parent_id, depth) as (
        select id, parent_id, 0 from collections
          where id in (${startList}) and deleted_at is null
        union
        select c.id, c.parent_id, chain.depth + 1 from collections c
          join chain on c.id = chain.parent_id
          where chain.depth < 50 and c.deleted_at is null
      ) select distinct id, parent_id from chain`);
    for (const r of chainRows) parentMap.set(r.id, r.parent_id);
  }
  const allFolderIds = [...parentMap.keys()];
  const sceneIdList = scenesRows.map((s) => s.id);

  const [spaceRows, folderShareRows, boardShareRows] = await Promise.all([
    db
      .select({
        spaceId: schema.spaceMembers.spaceId,
        principalType: schema.spaceMembers.principalType,
        principalId: schema.spaceMembers.principalId,
        role: schema.spaceMembers.role,
      })
      .from(schema.spaceMembers)
      .innerJoin(schema.spaces, eq(schema.spaces.id, schema.spaceMembers.spaceId))
      .where(
        and(
          inArray(schema.spaceMembers.spaceId, spaceIds),
          isNull(schema.spaces.deletedAt),
          principalIs(schema.spaceMembers, person.id, groupIds),
        ),
      ),
    allFolderIds.length
      ? db
          .select({
            collectionId: schema.collectionShares.collectionId,
            principalType: schema.collectionShares.principalType,
            principalId: schema.collectionShares.principalId,
            role: schema.collectionShares.role,
          })
          .from(schema.collectionShares)
          .where(
            and(
              inArray(schema.collectionShares.collectionId, allFolderIds),
              principalIs(schema.collectionShares, person.id, groupIds),
            ),
          )
      : Promise.resolve([]),
    db
      .select({
        sceneId: schema.sceneShares.sceneId,
        principalType: schema.sceneShares.principalType,
        principalId: schema.sceneShares.principalId,
        role: schema.sceneShares.role,
        expiresAt: schema.sceneShares.expiresAt,
      })
      .from(schema.sceneShares)
      .where(
        and(
          inArray(schema.sceneShares.sceneId, sceneIdList),
          principalIs(schema.sceneShares, person.id, groupIds),
        ),
      ),
  ]);

  const spaceGrants = new Map<string, Grant[]>();
  for (const r of spaceRows) {
    const list = spaceGrants.get(r.spaceId) ?? [];
    list.push(grant(r));
    spaceGrants.set(r.spaceId, list);
  }
  const folderGrants = new Map<string, Grant[]>();
  for (const r of folderShareRows) {
    const list = folderGrants.get(r.collectionId) ?? [];
    list.push(grant(r));
    folderGrants.set(r.collectionId, list);
  }
  const boardGrants = new Map<string, (Grant & { expiresAt: Date | null })[]>();
  for (const r of boardShareRows) {
    const list = boardGrants.get(r.sceneId) ?? [];
    list.push({ ...grant(r), expiresAt: r.expiresAt });
    boardGrants.set(r.sceneId, list);
  }

  const now = new Date();
  const isGuest = person.instanceRole === "guest";
  for (const s of scenesRows) {
    const folders: Grant[] = [];
    const seen = new Set<string>();
    let cur: string | null = s.collectionId;
    let depth = 0;
    while (cur && depth++ < 50 && !seen.has(cur) && parentMap.has(cur)) {
      seen.add(cur);
      const g = folderGrants.get(cur);
      if (g) folders.push(...g);
      cur = parentMap.get(cur) ?? null;
    }
    const got = effectiveAccess({
      userId: person.id,
      isGuest,
      groupIds,
      space: spaceGrants.get(s.spaceId) ?? [],
      folders,
      board: boardGrants.get(s.id) ?? [],
      generalAccess: s.generalAccess,
      maxLinkRole,
      now,
    });
    if (got) result.set(s.id, got);
  }
  return result;
}

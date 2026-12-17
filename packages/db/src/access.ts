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

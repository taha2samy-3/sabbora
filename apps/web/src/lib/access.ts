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
import { and, eq, isNull } from "drizzle-orm";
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

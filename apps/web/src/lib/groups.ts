// Groups (spec 04 §6.2, ADR 0030): IdP groups mirror the `groups` claim on every login and
// token refresh; local groups are made and managed in the app (ADR 0019).
import { type Db, type DbLike, schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";
import { and, count, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { Person } from "./access.ts";
import { audit } from "./audit.ts";
import { getEnv } from "./env.ts";
import { HttpError } from "./http.ts";
import { permissionsChanged } from "./live-events.ts";

const MAX_IDP_GROUPS = 500;

/**
 * Makes the person's IdP group memberships match the claim: joins the ones listed (creating
 * the group the first time anyone has it) and leaves the others. Returns whether anything changed.
 */
export async function syncIdpGroups(db: DbLike, userId: string, claim: string[]): Promise<boolean> {
  const names = [...new Set(claim.map((g) => g.trim()).filter(Boolean))].slice(0, MAX_IDP_GROUPS);
  if (names.length) {
    await db
      .insert(schema.groups)
      .values(
        names.map((n) => ({ id: newId("group"), source: "idp" as const, externalId: n, name: n })),
      )
      .onConflictDoNothing({
        target: schema.groups.externalId,
        where: sql`${schema.groups.source} = 'idp'`,
      });
  }
  const wanted = names.length
    ? await db
        .select({ id: schema.groups.id })
        .from(schema.groups)
        .where(and(eq(schema.groups.source, "idp"), inArray(schema.groups.externalId, names)))
    : [];
  const wantedIds = wanted.map((g) => g.id);
  const left = await db
    .delete(schema.groupMembers)
    .where(
      and(
        eq(schema.groupMembers.memberType, "user"),
        eq(schema.groupMembers.memberId, userId),
        eq(schema.groupMembers.source, "idp"),
        wantedIds.length ? notInArray(schema.groupMembers.groupId, wantedIds) : undefined,
      ),
    )
    .returning({ id: schema.groupMembers.groupId });
  const joined = wantedIds.length
    ? await db
        .insert(schema.groupMembers)
        .values(
          wantedIds.map((groupId) => ({
            groupId,
            memberType: "user" as const,
            memberId: userId,
            source: "idp" as const,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: schema.groupMembers.groupId })
    : [];
  return left.length + joined.length > 0;
}

/** After a sync outside a transaction: tell open boards to re-check. */
export async function afterGroupSync(changed: boolean) {
  if (changed) await permissionsChanged({});
}

export type GroupRole = "manager" | "member";

/** The person's role in a local group (managers edit it), or null. */
export async function groupRoleOf(
  db: DbLike,
  groupId: string,
  userId: string,
): Promise<GroupRole | null> {
  const [m] = await db
    .select({ role: schema.groupMembers.role })
    .from(schema.groupMembers)
    .where(
      and(
        eq(schema.groupMembers.groupId, groupId),
        eq(schema.groupMembers.memberType, "user"),
        eq(schema.groupMembers.memberId, userId),
      ),
    );
  return m?.role ?? null;
}

export async function loadGroup(db: DbLike, groupId: string) {
  const [g] = await db
    .select()
    .from(schema.groups)
    .where(and(eq(schema.groups.id, groupId), isNull(schema.groups.deletedAt)));
  return g ?? null;
}

/** A local group the person may manage (404 otherwise; IdP groups are never edited here). */
async function managed(db: DbLike, actor: Person, groupId: string) {
  const g = await loadGroup(db, groupId);
  if (!g) throw new HttpError(404, "not found");
  if (g.source !== "local")
    throw new HttpError(403, "groups from the company directory are managed there");
  const role = await groupRoleOf(db, groupId, actor.id);
  if (role !== "manager" && actor.instanceRole !== "admin")
    throw new HttpError(403, "only managers can change this group");
  return g;
}

export async function createLocalGroup(
  db: Db,
  actor: Person,
  input: { name: string; description: string; visibility: "public" | "private" },
) {
  if (actor.instanceRole === "guest") throw new HttpError(403, "guests cannot create groups");
  if (actor.instanceRole !== "admin" && !getEnv().ALLOW_MEMBER_CREATE_GROUPS)
    throw new HttpError(403, "only admins can create groups");
  const id = newId("group");
  await db.transaction(async (tx) => {
    await tx.insert(schema.groups).values({ id, source: "local", ...input, createdBy: actor.id });
    await tx.insert(schema.groupMembers).values({
      groupId: id,
      memberType: "user",
      memberId: actor.id,
      role: "manager",
    });
    await audit(tx, {
      actorType: "user",
      actorId: actor.id,
      action: "group.created",
      targetType: "group",
      targetId: id,
      metadata: { name: input.name, visibility: input.visibility },
    });
  });
  return id;
}

/** Add a person, or an IdP group (local groups hold IdP groups, one level: spec 04 §6.2). */
export async function addGroupMember(
  db: Db,
  actor: Person,
  groupId: string,
  member: { type: "user" | "group"; id: string },
  role: GroupRole,
) {
  await managed(db, actor, groupId);
  if (member.type === "group") {
    const inner = await loadGroup(db, member.id);
    if (inner?.source !== "idp")
      throw new HttpError(400, "only company-directory groups can be added to a group");
    if (role === "manager") throw new HttpError(400, "a group cannot manage a group");
  } else {
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, member.id));
    if (u?.status !== "active") throw new HttpError(400, "no such person");
  }
  await db
    .insert(schema.groupMembers)
    .values({ groupId, memberType: member.type, memberId: member.id, role })
    .onConflictDoUpdate({
      target: [
        schema.groupMembers.groupId,
        schema.groupMembers.memberType,
        schema.groupMembers.memberId,
      ],
      set: { role },
    });
  await audit(db, {
    actorType: "user",
    actorId: actor.id,
    action: "group.member_set",
    targetType: "group",
    targetId: groupId,
    metadata: { member, role },
  });
  await permissionsChanged({});
}

export async function removeGroupMember(
  db: Db,
  actor: Person,
  groupId: string,
  member: { type: "user" | "group"; id: string },
) {
  await managed(db, actor, groupId);
  await db.transaction(async (tx) => {
    await tx
      .delete(schema.groupMembers)
      .where(
        and(
          eq(schema.groupMembers.groupId, groupId),
          eq(schema.groupMembers.memberType, member.type),
          eq(schema.groupMembers.memberId, member.id),
        ),
      );
    // a group always keeps a manager
    const [left] = await tx
      .select({ n: count() })
      .from(schema.groupMembers)
      .where(
        and(eq(schema.groupMembers.groupId, groupId), eq(schema.groupMembers.role, "manager")),
      );
    if (!left?.n) throw new HttpError(400, "a group needs at least one manager");
    await audit(tx, {
      actorType: "user",
      actorId: actor.id,
      action: "group.member_removed",
      targetType: "group",
      targetId: groupId,
      metadata: { member },
    });
  });
  await permissionsChanged({});
}

/** How many boards and folders a group is shared on (the warning before deleting it). */
export async function groupShareCount(db: DbLike, groupId: string) {
  const [[boards], [folders], [spaces]] = await Promise.all([
    db
      .select({ n: count() })
      .from(schema.sceneShares)
      .where(
        and(
          eq(schema.sceneShares.principalType, "group"),
          eq(schema.sceneShares.principalId, groupId),
        ),
      ),
    db
      .select({ n: count() })
      .from(schema.collectionShares)
      .where(
        and(
          eq(schema.collectionShares.principalType, "group"),
          eq(schema.collectionShares.principalId, groupId),
        ),
      ),
    db
      .select({ n: count() })
      .from(schema.spaceMembers)
      .where(
        and(
          eq(schema.spaceMembers.principalType, "group"),
          eq(schema.spaceMembers.principalId, groupId),
        ),
      ),
  ]);
  return (boards?.n ?? 0) + (folders?.n ?? 0) + (spaces?.n ?? 0);
}

/** Deleting a group takes away every share it had (spec 04 §6.2). */
export async function deleteLocalGroup(db: Db, actor: Person, groupId: string) {
  await managed(db, actor, groupId);
  await db.transaction(async (tx) => {
    const p = (
      t: typeof schema.sceneShares | typeof schema.collectionShares | typeof schema.spaceMembers,
    ) => and(eq(t.principalType, "group"), eq(t.principalId, groupId));
    await tx.delete(schema.sceneShares).where(p(schema.sceneShares));
    await tx.delete(schema.collectionShares).where(p(schema.collectionShares));
    await tx.delete(schema.spaceMembers).where(p(schema.spaceMembers));
    await tx.delete(schema.groupMembers).where(eq(schema.groupMembers.groupId, groupId));
    await tx
      .update(schema.groups)
      .set({ deletedAt: new Date() })
      .where(eq(schema.groups.id, groupId));
    await audit(tx, {
      actorType: "user",
      actorId: actor.id,
      action: "group.deleted",
      targetType: "group",
      targetId: groupId,
    });
  });
  await permissionsChanged({});
}

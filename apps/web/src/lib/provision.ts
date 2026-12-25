// JIT provisioning on OIDC login (spec 04 §3.1): identity → user → personal space.
import { type Db, type DbLike, schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";
import { and, eq, sql } from "drizzle-orm";
import { audit } from "./audit.ts";
import { instanceRoleFor, isAllowed, type ProfileFromClaims } from "./claims.ts";
import { afterGroupSync, syncIdpGroups } from "./groups.ts";

export class LoginDenied extends Error {
  readonly reason: "not_in_allowed_groups" | "deactivated";
  constructor(reason: "not_in_allowed_groups" | "deactivated") {
    super(reason);
    this.reason = reason;
  }
}

type Input = {
  issuer: string;
  profile: ProfileFromClaims;
  rawClaims: Record<string, unknown>;
  adminGroups: string[];
  allowedGroups: string[];
  ip: string | null;
};

export async function provisionUser(db: Db, input: Input) {
  const { issuer, profile } = input;
  if (!isAllowed(profile.groups, input.allowedGroups))
    throw new LoginDenied("not_in_allowed_groups");
  const now = new Date();
  const role = instanceRoleFor(profile.groups, input.adminGroups);

  const result = await db.transaction(async (tx) => {
    // Serialize concurrent first-time logins for the same (issuer, subject) so parallel
    // requests (e.g. multiple tabs or E2E workers) never race on identities_issuer_subject_uq.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${issuer}), hashtext(${profile.subject}))`,
    );
    const existing = await tx
      .select({ identity: schema.identities, user: schema.users })
      .from(schema.identities)
      .innerJoin(schema.users, eq(schema.users.id, schema.identities.userId))
      .where(
        and(eq(schema.identities.issuer, issuer), eq(schema.identities.subject, profile.subject)),
      )
      .limit(1);

    let userId: string;
    let created = false;
    const found = existing[0];
    if (found) {
      if (found.user.status !== "active") throw new LoginDenied("deactivated");
      userId = found.user.id;
      // guests are managed by admins, never promoted by group sync
      const nextRole = found.user.instanceRole === "guest" ? "guest" : role;
      await tx
        .update(schema.users)
        .set({
          email: profile.email,
          name: profile.name,
          avatarUrl: profile.avatarUrl,
          instanceRole: nextRole,
          lastLoginAt: now,
        })
        .where(eq(schema.users.id, userId));
      await tx
        .update(schema.identities)
        .set({
          email: profile.email,
          groups: profile.groups,
          rawClaims: input.rawClaims,
          lastLoginAt: now,
        })
        .where(eq(schema.identities.id, found.identity.id));
      if (nextRole !== found.user.instanceRole) {
        await audit(tx, {
          actorType: "system",
          action: "user.role_changed",
          targetType: "user",
          targetId: userId,
          metadata: { from: found.user.instanceRole, to: nextRole, via: "idp_groups" },
        });
      }
    } else {
      userId = newId("user");
      created = true;
      await tx.insert(schema.users).values({
        id: userId,
        email: profile.email,
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        instanceRole: role,
        lastLoginAt: now,
      });
      await tx.insert(schema.identities).values({
        id: newId("identity"),
        userId,
        issuer,
        subject: profile.subject,
        email: profile.email,
        groups: profile.groups,
        rawClaims: input.rawClaims,
        lastLoginAt: now,
      });
      await audit(tx, {
        actorType: "system",
        action: "user.provisioned",
        targetType: "user",
        targetId: userId,
        metadata: { issuer, role },
        ip: input.ip,
      });
    }

    const personalSpaceId = await ensurePersonalSpace(tx, userId);
    // IdP groups follow the claim on every login (spec 04 §3.2)
    const groupsChanged = await syncIdpGroups(tx, userId, profile.groups);
    const [user] = await tx.select().from(schema.users).where(eq(schema.users.id, userId));
    if (!user) throw new Error("user vanished during provisioning");
    return { user, personalSpaceId, created, groupsChanged };
  });
  await afterGroupSync(result.groupsChanged);
  return result;
}

export async function ensurePersonalSpace(db: DbLike, userId: string): Promise<string> {
  const selectExisting = async () =>
    (
      await db
        .select({ id: schema.spaces.id })
        .from(schema.spaces)
        .where(and(eq(schema.spaces.ownerUserId, userId), eq(schema.spaces.type, "personal")))
        .limit(1)
    )[0];

  const existing = await selectExisting();
  if (existing) return existing.id;

  const id = newId("space");
  const inserted = await db
    .insert(schema.spaces)
    .values({ id, type: "personal", name: "Personal", ownerUserId: userId })
    .onConflictDoNothing({
      target: schema.spaces.ownerUserId,
      where: sql`${schema.spaces.type} = 'personal'`,
    })
    .returning({ id: schema.spaces.id });
  if (!inserted[0]) {
    const concurrent = await selectExisting();
    if (concurrent) return concurrent.id;
    throw new Error("personal space vanished during provisioning");
  }
  await db
    .insert(schema.spaceMembers)
    .values({ spaceId: id, principalType: "user", principalId: userId, role: "owner" })
    .onConflictDoNothing();
  await audit(db, {
    actorType: "system",
    action: "space.created",
    targetType: "space",
    targetId: id,
    metadata: { type: "personal", owner: userId },
  });
  return id;
}

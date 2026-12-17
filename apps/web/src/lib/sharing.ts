// Sharing boards and folders with people and groups, general access and share links
// (spec 04 §6.3–6.5, ADR 0030). Every change re-checks the actor's own role first.
import { type Db, type DbLike, schema } from "@sabbora/db";
import { folderChain, type Person } from "@sabbora/db/access";
import {
  atLeast,
  canGrant,
  type GeneralAccess,
  maxRole,
  newId,
  type PrincipalType,
  type Role,
} from "@sabbora/shared";
import { and, count, eq, gt, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { folderRoleFor, sceneForUser } from "./access.ts";
import { audit } from "./audit.ts";
import { randomToken, sha256 } from "./crypto.ts";
import { getEnv } from "./env.ts";
import { HttpError } from "./http.ts";
import { permissionsChanged } from "./live-events.ts";

export type ShareTarget = { kind: "scene" | "collection"; id: string };
export type Principal = { principalType: PrincipalType; principalId: string };

export type ShareEntry = Principal & {
  name: string;
  /** e-mail for people, "12 members" for groups */
  detail: string;
  idp: boolean;
  role: Role;
  /** where an inherited grant comes from; null = given right here */
  inherited: { kind: "space" | "folder"; name: string } | null;
  /** came from opening a share link */
  viaLink: boolean;
  expiresAt: string | null;
};

export type ShareState = {
  target: ShareTarget;
  title: string;
  myRole: Role;
  canShare: boolean;
  entries: ShareEntry[];
  /** boards only */
  generalAccess: GeneralAccess | null;
  links: { id: string; role: Role; expiresAt: string; createdBy: string | null }[];
  policy: { maxLinkRole: Role; linkMaxDays: number };
};

type Resolved = {
  role: Role;
  spaceId: string;
  title: string;
  /** folders that pass their shares down to the target (nearest first), not the target itself */
  inheritedFolders: string[];
  scene: typeof schema.scenes.$inferSelect | null;
};

async function resolve(db: DbLike, actor: Person, target: ShareTarget): Promise<Resolved> {
  if (target.kind === "scene") {
    const access = await sceneForUser(db, actor, target.id);
    if (!access) throw new HttpError(404, "not found");
    return {
      role: access.role,
      spaceId: access.scene.spaceId,
      title: access.scene.title,
      inheritedFolders: await folderChain(db, access.scene.collectionId),
      scene: access.scene,
    };
  }
  const [c] = await db
    .select()
    .from(schema.collections)
    .where(and(eq(schema.collections.id, target.id), isNull(schema.collections.deletedAt)))
    .limit(1);
  if (!c) throw new HttpError(404, "not found");
  const role = await folderRoleFor(db, actor, c.spaceId, c.id);
  if (!role) throw new HttpError(404, "not found");
  return {
    role,
    spaceId: c.spaceId,
    title: c.name,
    inheritedFolders: (await folderChain(db, c.parentId)) ?? [],
    scene: null,
  };
}

/** Names and details for people and groups, by id. */
async function describe(db: DbLike, list: Principal[]) {
  const userIds = list.filter((p) => p.principalType === "user").map((p) => p.principalId);
  const groupIds = list.filter((p) => p.principalType === "group").map((p) => p.principalId);
  const [users, groups, sizes] = await Promise.all([
    userIds.length
      ? db
          .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
          .from(schema.users)
          .where(inArray(schema.users.id, userIds))
      : [],
    groupIds.length
      ? db
          .select({ id: schema.groups.id, name: schema.groups.name, source: schema.groups.source })
          .from(schema.groups)
          .where(and(inArray(schema.groups.id, groupIds), isNull(schema.groups.deletedAt)))
      : [],
    groupIds.length
      ? db
          .select({ id: schema.groupMembers.groupId, n: count() })
          .from(schema.groupMembers)
          .where(inArray(schema.groupMembers.groupId, groupIds))
          .groupBy(schema.groupMembers.groupId)
      : [],
  ]);
  const size = new Map(sizes.map((s) => [s.id, s.n]));
  const out = new Map<string, { name: string; detail: string; idp: boolean }>();
  for (const u of users) out.set(`user:${u.id}`, { name: u.name, detail: u.email, idp: false });
  for (const g of groups) {
    const n = size.get(g.id) ?? 0;
    out.set(`group:${g.id}`, {
      name: g.name,
      detail: `${n} member${n === 1 ? "" : "s"}`,
      idp: g.source === "idp",
    });
  }
  return out;
}

export async function shareState(
  db: DbLike,
  actor: Person,
  target: ShareTarget,
): Promise<ShareState> {
  const r = await resolve(db, actor, target);
  const env = getEnv();
  const [space, folders, direct, links, spaceRow, folderRows] = await Promise.all([
    db.select().from(schema.spaceMembers).where(eq(schema.spaceMembers.spaceId, r.spaceId)),
    r.inheritedFolders.length
      ? db
          .select()
          .from(schema.collectionShares)
          .where(inArray(schema.collectionShares.collectionId, r.inheritedFolders))
      : [],
    target.kind === "scene"
      ? db.select().from(schema.sceneShares).where(eq(schema.sceneShares.sceneId, target.id))
      : db
          .select()
          .from(schema.collectionShares)
          .where(eq(schema.collectionShares.collectionId, target.id)),
    target.kind === "scene"
      ? db
          .select()
          .from(schema.shareLinks)
          .where(
            and(
              eq(schema.shareLinks.sceneId, target.id),
              isNull(schema.shareLinks.revokedAt),
              gt(schema.shareLinks.expiresAt, new Date()),
            ),
          )
      : [],
    db.select().from(schema.spaces).where(eq(schema.spaces.id, r.spaceId)),
    r.inheritedFolders.length
      ? db
          .select({ id: schema.collections.id, name: schema.collections.name })
          .from(schema.collections)
          .where(inArray(schema.collections.id, r.inheritedFolders))
      : [],
  ]);
  const now = new Date();
  const live = direct.filter((d) => !("expiresAt" in d) || !d.expiresAt || d.expiresAt > now);
  const names = await describe(db, [...space, ...folders, ...live]);
  const folderName = new Map(folderRows.map((f) => [f.id, f.name]));
  const spaceName =
    spaceRow[0]?.type === "personal" ? "Personal space" : (spaceRow[0]?.name ?? "space");
  const entry = (
    g: Principal & { role: Role },
    inherited: ShareEntry["inherited"],
    extra: { linkId?: string | null; expiresAt?: Date | null } = {},
  ): ShareEntry | null => {
    const d = names.get(`${g.principalType}:${g.principalId}`);
    if (!d) return null;
    return {
      principalType: g.principalType,
      principalId: g.principalId,
      role: g.role,
      ...d,
      inherited,
      viaLink: !!extra.linkId,
      expiresAt: extra.expiresAt?.toISOString() ?? null,
    };
  };
  const entries = [
    ...live.map((d) =>
      entry(d, null, "linkId" in d ? { linkId: d.linkId, expiresAt: d.expiresAt } : {}),
    ),
    ...folders.map((f) =>
      entry(f, { kind: "folder", name: folderName.get(f.collectionId) ?? "folder" }),
    ),
    ...space.map((s) => entry(s, { kind: "space", name: spaceName })),
  ].filter((e): e is ShareEntry => !!e);
  return {
    target,
    title: r.title,
    myRole: r.role,
    canShare: canGrant(r.role, "viewer"),
    entries,
    generalAccess: r.scene?.generalAccess ?? null,
    links: links.map((l) => ({
      id: l.id,
      role: l.role,
      expiresAt: l.expiresAt.toISOString(),
      createdBy: l.createdBy,
    })),
    policy: { maxLinkRole: env.MAX_LINK_ROLE, linkMaxDays: env.SHARE_LINK_MAX_DAYS },
  };
}

/** Groups the person can see and share with: public ones, and private ones they are in. */
export async function visibleGroupIds(db: DbLike, userId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: schema.groups.id })
    .from(schema.groups)
    .leftJoin(
      schema.groupMembers,
      and(
        eq(schema.groupMembers.groupId, schema.groups.id),
        eq(schema.groupMembers.memberType, "user"),
        eq(schema.groupMembers.memberId, userId),
      ),
    )
    .where(
      and(
        isNull(schema.groups.deletedAt),
        or(
          eq(schema.groups.visibility, "public"),
          sql`${schema.groupMembers.memberId} is not null`,
        ),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

async function assertPrincipal(db: DbLike, actor: Person, p: Principal) {
  if (p.principalType === "user") {
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, p.principalId));
    if (u?.status !== "active") throw new HttpError(400, "no such person");
    if (u.instanceRole === "guest" && !getEnv().ALLOW_SHARE_WITH_GUESTS)
      throw new HttpError(403, "sharing with guests is turned off");
    return;
  }
  if (!(await visibleGroupIds(db, actor.id)).has(p.principalId))
    throw new HttpError(400, "no such group");
}

/** Give a person or group a role here, change it, or take it away (role null). */
export async function setShare(
  db: Db,
  actor: Person,
  target: ShareTarget,
  p: Principal,
  role: Role | null,
) {
  const r = await resolve(db, actor, target);
  if (role) {
    if (!canGrant(r.role, role)) throw new HttpError(403, "you cannot give that role");
    await assertPrincipal(db, actor, p);
  }
  const values = { ...p, role: role ?? "viewer", grantedBy: actor.id };
  await db.transaction(async (tx) => {
    const table = target.kind === "scene" ? schema.sceneShares : schema.collectionShares;
    const where =
      target.kind === "scene"
        ? and(
            eq(schema.sceneShares.sceneId, target.id),
            eq(schema.sceneShares.principalType, p.principalType),
            eq(schema.sceneShares.principalId, p.principalId),
          )
        : and(
            eq(schema.collectionShares.collectionId, target.id),
            eq(schema.collectionShares.principalType, p.principalType),
            eq(schema.collectionShares.principalId, p.principalId),
          );
    const [current] = await tx.select({ role: table.role }).from(table).where(where);
    // you may only change or remove grants you could have given yourself
    if (current && !canGrant(r.role, current.role))
      throw new HttpError(403, "you cannot change that person's access");
    await tx.delete(table).where(where);
    if (role) {
      if (target.kind === "scene")
        await tx.insert(schema.sceneShares).values({ sceneId: target.id, ...values });
      else await tx.insert(schema.collectionShares).values({ collectionId: target.id, ...values });
    }
    await audit(tx, {
      actorType: "user",
      actorId: actor.id,
      action: role ? "share.set" : "share.removed",
      targetType: target.kind,
      targetId: target.id,
      metadata: { principal: p, role, before: current?.role ?? null },
    });
  });
  await permissionsChanged(target.kind === "scene" ? { sceneId: target.id } : {});
}

export async function setGeneralAccess(
  db: Db,
  actor: Person,
  sceneId: string,
  value: GeneralAccess,
) {
  const r = await resolve(db, actor, { kind: "scene", id: sceneId });
  if (!canGrant(r.role, "viewer")) throw new HttpError(403, "you cannot share this board");
  if (value !== "restricted") {
    if (!canGrant(r.role, value)) throw new HttpError(403, "you cannot give that role");
    if (!atLeast(getEnv().MAX_LINK_ROLE, value))
      throw new HttpError(400, `"everyone" can get ${getEnv().MAX_LINK_ROLE} at most`);
  }
  await db.update(schema.scenes).set({ generalAccess: value }).where(eq(schema.scenes.id, sceneId));
  await audit(db, {
    actorType: "user",
    actorId: actor.id,
    action: "share.general_access",
    targetType: "scene",
    targetId: sceneId,
    metadata: { value },
  });
  await permissionsChanged({ sceneId });
}

/** A new share link; the token is shown once (only its hash is kept). */
export async function createShareLink(
  db: Db,
  actor: Person,
  sceneId: string,
  role: Role,
  days: number,
) {
  const r = await resolve(db, actor, { kind: "scene", id: sceneId });
  const env = getEnv();
  if (!canGrant(r.role, role)) throw new HttpError(403, "you cannot give that role");
  if (!atLeast(env.MAX_LINK_ROLE, role))
    throw new HttpError(400, `links can give ${env.MAX_LINK_ROLE} at most`);
  const token = randomToken(24);
  const id = newId("link");
  const expiresAt = new Date(Date.now() + Math.min(days, env.SHARE_LINK_MAX_DAYS) * 86_400_000);
  await db.insert(schema.shareLinks).values({
    id,
    sceneId,
    tokenHash: sha256(token),
    role,
    expiresAt,
    createdBy: actor.id,
  });
  await audit(db, {
    actorType: "user",
    actorId: actor.id,
    action: "share_link.created",
    targetType: "scene",
    targetId: sceneId,
    metadata: { linkId: id, role, expiresAt },
  });
  return { id, url: `${env.APP_URL}/join/${token}`, expiresAt: expiresAt.toISOString() };
}

/** Revoking a link also takes back the access it gave. */
export async function revokeShareLink(db: Db, actor: Person, sceneId: string, linkId: string) {
  const r = await resolve(db, actor, { kind: "scene", id: sceneId });
  if (!canGrant(r.role, "viewer")) throw new HttpError(403, "you cannot share this board");
  await db.transaction(async (tx) => {
    const done = await tx
      .update(schema.shareLinks)
      .set({ revokedAt: new Date() })
      .where(and(eq(schema.shareLinks.id, linkId), eq(schema.shareLinks.sceneId, sceneId)))
      .returning({ id: schema.shareLinks.id });
    if (!done.length) throw new HttpError(404, "no such link");
    await tx.delete(schema.sceneShares).where(eq(schema.sceneShares.linkId, linkId));
    await audit(tx, {
      actorType: "user",
      actorId: actor.id,
      action: "share_link.revoked",
      targetType: "scene",
      targetId: sceneId,
      metadata: { linkId },
    });
  });
  await permissionsChanged({ sceneId });
}

/**
 * Opening a share link: the signed-in person gets its role on the board until the link
 * expires, unless they already have as much from a share of their own.
 */
export async function redeemShareLink(db: Db, person: Person, token: string) {
  const [link] = await db
    .select()
    .from(schema.shareLinks)
    .innerJoin(schema.scenes, eq(schema.scenes.id, schema.shareLinks.sceneId))
    .where(
      and(
        eq(schema.shareLinks.tokenHash, sha256(token)),
        isNull(schema.shareLinks.revokedAt),
        gt(schema.shareLinks.expiresAt, new Date()),
        isNull(schema.scenes.deletedAt),
      ),
    );
  if (!link) return null;
  const l = link.share_links;
  if (person.instanceRole === "guest" && !getEnv().ALLOW_SHARE_WITH_GUESTS) return null;
  const where = and(
    eq(schema.sceneShares.sceneId, l.sceneId),
    eq(schema.sceneShares.principalType, "user"),
    eq(schema.sceneShares.principalId, person.id),
  );
  const [mine] = await db.select().from(schema.sceneShares).where(where);
  const keep =
    mine && (!mine.linkId || mine.linkId === l.id) && maxRole(mine.role, l.role) === mine.role;
  if (!keep) {
    await db.delete(schema.sceneShares).where(where);
    await db.insert(schema.sceneShares).values({
      sceneId: l.sceneId,
      principalType: "user",
      principalId: person.id,
      role: mine && !mine.linkId ? (maxRole(mine.role, l.role) as Role) : l.role,
      grantedBy: l.createdBy,
      linkId: mine && !mine.linkId ? null : l.id,
      expiresAt: mine && !mine.linkId ? null : l.expiresAt,
    });
    await audit(db, {
      actorType: "user",
      actorId: person.id,
      action: "share_link.opened",
      targetType: "scene",
      targetId: l.sceneId,
      metadata: { linkId: l.id, role: l.role },
    });
  }
  return l.sceneId;
}

/** People and groups matching a search, for the share dialog and group editor. */
export async function searchPrincipals(db: DbLike, actor: Person, q: string) {
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const allowGuests = getEnv().ALLOW_SHARE_WITH_GUESTS;
  const [users, groups] = await Promise.all([
    db
      .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
      .from(schema.users)
      .where(
        and(
          eq(schema.users.status, "active"),
          ne(schema.users.id, actor.id),
          allowGuests ? undefined : ne(schema.users.instanceRole, "guest"),
          or(ilike(schema.users.name, like), ilike(schema.users.email, like)),
        ),
      )
      .limit(8),
    db
      .select({ id: schema.groups.id, name: schema.groups.name })
      .from(schema.groups)
      .where(and(isNull(schema.groups.deletedAt), ilike(schema.groups.name, like)))
      .limit(20),
  ]);
  const visible = await visibleGroupIds(db, actor.id);
  const shown = groups.filter((g) => visible.has(g.id)).slice(0, 8);
  const names = await describe(
    db,
    shown.map((g) => ({ principalType: "group" as const, principalId: g.id })),
  );
  return [
    ...shown.map((g) => ({
      principalType: "group" as const,
      principalId: g.id,
      ...(names.get(`group:${g.id}`) ?? { name: g.name, detail: "", idp: false }),
    })),
    ...users.map((u) => ({
      principalType: "user" as const,
      principalId: u.id,
      name: u.name,
      detail: u.email,
      idp: false,
    })),
  ];
}

/**
 * "Who has access" (spec 04 §6.3): every person with a role on the board after groups and
 * inheritance are expanded, each computed by the same effectiveAccess as every check.
 * People who only get the board's general access are summed up, not listed.
 */
export async function whoHasAccess(db: DbLike, actor: Person, sceneId: string) {
  const r = await resolve(db, actor, { kind: "scene", id: sceneId });
  const state = await shareState(db, actor, { kind: "scene", id: sceneId });
  const userIds = new Set(
    state.entries.filter((e) => e.principalType === "user").map((e) => e.principalId),
  );
  const groupIds = state.entries
    .filter((e) => e.principalType === "group")
    .map((e) => e.principalId);
  if (groupIds.length) {
    const members = await db
      .select({ type: schema.groupMembers.memberType, id: schema.groupMembers.memberId })
      .from(schema.groupMembers)
      .where(inArray(schema.groupMembers.groupId, groupIds));
    for (const m of members) if (m.type === "user") userIds.add(m.id);
    // IdP groups inside local groups (one level)
    const nested = members.filter((m) => m.type === "group").map((m) => m.id);
    if (nested.length) {
      const more = await db
        .select({ id: schema.groupMembers.memberId })
        .from(schema.groupMembers)
        .where(
          and(
            inArray(schema.groupMembers.groupId, nested),
            eq(schema.groupMembers.memberType, "user"),
          ),
        );
      for (const m of more) userIds.add(m.id);
    }
  }
  const ids = [...userIds].slice(0, 500);
  const users = ids.length
    ? await db
        .select()
        .from(schema.users)
        .where(and(inArray(schema.users.id, ids), eq(schema.users.status, "active")))
    : [];
  const people = (
    await Promise.all(
      users.map(async (u) => {
        const a = await sceneForUser(db, u, sceneId);
        return a ? { id: u.id, name: u.name, email: u.email, role: a.role, via: a.via } : null;
      }),
    )
  ).filter((p) => !!p);
  return {
    people: people.sort((a, b) => a.name.localeCompare(b.name)),
    everyone: r.scene?.generalAccess === "restricted" ? null : (r.scene?.generalAccess ?? null),
  };
}

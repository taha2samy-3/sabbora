// Role ordering shared by web, realtime and worker (spec 04 §5.2, ADR 0006: additive only).
export const SPACE_ROLES = ["viewer", "commenter", "editor", "owner"] as const;
export type Role = (typeof SPACE_ROLES)[number];

const rank = (r: Role | null | undefined) => (r ? SPACE_ROLES.indexOf(r) : -1);

/** Highest of several grants (permissions only ever add up). */
export function maxRole(...roles: (Role | null | undefined)[]): Role | null {
  let best: Role | null = null;
  for (const r of roles) if (rank(r) > rank(best)) best = r ?? null;
  return best;
}

export const atLeast = (role: Role | null | undefined, needed: Role) => rank(role) >= rank(needed);
export const canView = (r: Role | null | undefined) => atLeast(r, "viewer");
export const canComment = (r: Role | null | undefined) => atLeast(r, "commenter");
export const canEdit = (r: Role | null | undefined) => atLeast(r, "editor");
export const canManage = (r: Role | null | undefined) => atLeast(r, "owner");

// ── effective role on a board (spec 04 §6.4) ──

export type PrincipalType = "user" | "group";
export type Grant = { principalType: PrincipalType; principalId: string; role: Role };
export type GeneralAccess = "restricted" | Exclude<Role, "owner">;
export type GrantSource = "space" | "folder" | "board" | "general";

/** Everything that decides one person's role on one board, already loaded. */
export type AccessFacts = {
  userId: string;
  /** guests see only what is shared with them: no general access (spec 04 §5.1) */
  isGuest: boolean;
  /** the person's groups, nested ones expanded (see expandGroups) */
  groupIds: readonly string[];
  /** members of the board's space */
  space: readonly Grant[];
  /** shares on the board's folder and every folder above it */
  folders: readonly Grant[];
  /** shares on the board itself; ones from a share link may expire */
  board: readonly (Grant & { expiresAt?: Date | null })[];
  generalAccess: GeneralAccess;
  /** instance policy: the most "everyone"/links may give (spec 04 §6.3) */
  maxLinkRole: Role;
  now: Date;
};

const capRole = (role: Role, cap: Role): Role => (atLeast(role, cap) ? cap : role);

/** The person's role on the board with where it comes from, or null (no access). Additive only. */
export function effectiveAccess(f: AccessFacts): { role: Role; via: GrantSource } | null {
  const groups = new Set(f.groupIds);
  const mine = (g: Grant) =>
    g.principalType === "user" ? g.principalId === f.userId : groups.has(g.principalId);
  let best: { role: Role; via: GrantSource } | null = null;
  const offer = (role: Role | null | undefined, via: GrantSource) => {
    if (role && (!best || (atLeast(role, best.role) && role !== best.role))) best = { role, via };
  };
  for (const g of f.space) if (mine(g)) offer(g.role, "space");
  for (const g of f.folders) if (mine(g)) offer(g.role, "folder");
  for (const g of f.board)
    if (mine(g) && (!g.expiresAt || g.expiresAt > f.now)) offer(g.role, "board");
  if (!f.isGuest && f.generalAccess !== "restricted")
    offer(capRole(f.generalAccess, f.maxLinkRole), "general");
  return best;
}

export const effectiveRole = (f: AccessFacts): Role | null => effectiveAccess(f)?.role ?? null;

/**
 * A person's groups: the ones they are in, plus local groups that contain one of those
 * (one level of nesting, spec 04 §6.2). `memberships` maps group → its member groups.
 */
export function expandGroups(
  direct: readonly string[],
  containing: readonly { groupId: string; memberGroupId: string }[],
): string[] {
  const mine = new Set(direct);
  const out = new Set(direct);
  for (const c of containing) if (mine.has(c.memberGroupId)) out.add(c.groupId);
  return [...out];
}

/**
 * May someone with `actor` give `role` to others? Owners give anything; editors up to editor
 * (spec 04 §5.2, "editors can share" is on by default); others nothing.
 */
export function canGrant(actor: Role | null | undefined, role: Role): boolean {
  if (actor === "owner") return true;
  if (actor === "editor") return role !== "owner";
  return false;
}

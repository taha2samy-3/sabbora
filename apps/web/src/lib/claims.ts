// Pure helpers for turning OIDC claims into a Sabbora user (spec 04 §2–3). Unit tested.
import type { InstanceRole } from "@sabbora/db";

export type ProfileFromClaims = {
  subject: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  groups: string[];
};

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

/** Keycloak may send "/eng" (full path); Entra sends object IDs. Normalize to plain strings. */
export function readGroups(claims: Record<string, unknown>, claimName: string): string[] {
  const raw = claims[claimName];
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[ ,]+/) : [];
  const groups = list
    .filter((g): g is string => typeof g === "string")
    .map((g) => g.trim().replace(/^\/+/, ""))
    .filter(Boolean);
  return [...new Set(groups)].sort();
}

export function profileFromClaims(
  claims: Record<string, unknown>,
  groupsClaim: string,
): ProfileFromClaims {
  const subject = str(claims.sub);
  if (!subject) throw new Error("id_token has no sub claim");
  const email = str(claims.email) ?? str(claims.preferred_username) ?? str(claims.upn) ?? subject;
  const name =
    str(claims.name) ??
    ([str(claims.given_name), str(claims.family_name)].filter(Boolean).join(" ") || undefined) ??
    str(claims.preferred_username) ??
    email;
  return {
    subject,
    email,
    name,
    avatarUrl: str(claims.picture) ?? null,
    groups: readGroups(claims, groupsClaim),
  };
}

export function isAllowed(groups: string[], allowedGroups: string[]): boolean {
  return allowedGroups.length === 0 || groups.some((g) => allowedGroups.includes(g));
}

export function instanceRoleFor(groups: string[], adminGroups: string[]): InstanceRole {
  return groups.some((g) => adminGroups.includes(g)) ? "admin" : "member";
}

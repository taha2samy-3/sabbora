import { describe, expect, it } from "vitest";
import {
  type AccessFacts,
  canComment,
  canEdit,
  canGrant,
  canManage,
  canView,
  effectiveAccess,
  effectiveRole,
  expandGroups,
  type Grant,
  type GrantSource,
  maxRole,
  type Role,
} from "./permissions.ts";

describe("maxRole", () => {
  it("picks the highest grant and ignores missing ones", () => {
    expect(maxRole("viewer", null, "editor", undefined, "commenter")).toBe("editor");
    expect(maxRole(null, undefined)).toBeNull();
  });
});

describe("capabilities", () => {
  const table: [Role | null, boolean, boolean, boolean, boolean][] = [
    // role       view   comment edit   manage
    [null, false, false, false, false],
    ["viewer", true, false, false, false],
    ["commenter", true, true, false, false],
    ["editor", true, true, true, false],
    ["owner", true, true, true, true],
  ];
  it.each(table)("%s", (role, view, comment, edit, manage) => {
    expect([canView(role), canComment(role), canEdit(role), canManage(role)]).toEqual([
      view,
      comment,
      edit,
      manage,
    ]);
  });
});

describe("effectiveAccess", () => {
  const base: AccessFacts = {
    userId: "usr_me",
    isGuest: false,
    groupIds: [],
    space: [],
    folders: [],
    board: [],
    generalAccess: "restricted",
    maxLinkRole: "commenter",
    now: new Date("2026-12-16T12:00:00Z"),
  };
  const u = (role: Role, id = "usr_me"): Grant => ({
    principalType: "user",
    principalId: id,
    role,
  });
  const g = (role: Role, id: string): Grant => ({ principalType: "group", principalId: id, role });
  const past = new Date("2026-12-01T00:00:00Z");
  const future = new Date("2027-01-01T00:00:00Z");

  const cases: [string, Partial<AccessFacts>, Role | null, GrantSource | null][] = [
    ["nothing → no access", {}, null, null],
    ["space owner", { space: [u("owner")] }, "owner", "space"],
    ["someone else's grant does not count", { space: [u("owner", "usr_other")] }, null, null],
    ["board share to me", { board: [u("viewer")] }, "viewer", "board"],
    [
      "board share to my group",
      { groupIds: ["grp_a"], board: [g("editor", "grp_a")] },
      "editor",
      "board",
    ],
    [
      "share to a group I'm not in",
      { groupIds: ["grp_b"], board: [g("editor", "grp_a")] },
      null,
      null,
    ],
    [
      "folder share is inherited",
      { groupIds: ["grp_a"], folders: [g("commenter", "grp_a")] },
      "commenter",
      "folder",
    ],
    [
      "highest wins: folder edit over board view",
      { folders: [u("editor")], board: [u("viewer")] },
      "editor",
      "folder",
    ],
    [
      "highest wins: board edit over space view",
      { space: [u("viewer")], board: [u("editor")] },
      "editor",
      "board",
    ],
    [
      "a lower grant never takes away",
      { space: [u("owner")], board: [u("viewer")] },
      "owner",
      "space",
    ],
    [
      "expired link share is ignored",
      { board: [{ ...u("commenter"), expiresAt: past }] },
      null,
      null,
    ],
    [
      "unexpired link share counts",
      { board: [{ ...u("commenter"), expiresAt: future }] },
      "commenter",
      "board",
    ],
    ["general access for members", { generalAccess: "viewer" }, "viewer", "general"],
    ["general access is capped by policy", { generalAccess: "editor" }, "commenter", "general"],
    [
      "general access with a higher cap",
      { generalAccess: "editor", maxLinkRole: "editor" },
      "editor",
      "general",
    ],
    ["guests never get general access", { isGuest: true, generalAccess: "viewer" }, null, null],
    [
      "guests get what is shared with them",
      { isGuest: true, board: [u("viewer")] },
      "viewer",
      "board",
    ],
    [
      "general does not lower a share",
      { generalAccess: "viewer", board: [u("editor")] },
      "editor",
      "board",
    ],
  ];
  it.each(cases)("%s", (_name, facts, role, via) => {
    const got = effectiveAccess({ ...base, ...facts });
    expect(got?.role ?? null).toBe(role);
    expect(got?.via ?? null).toBe(via);
    expect(effectiveRole({ ...base, ...facts })).toBe(role);
  });

  // property: the result is always the max of what applies (no source can lower another)
  it("adding any grant never lowers the role", () => {
    const roles: Role[] = ["viewer", "commenter", "editor", "owner"];
    for (const a of roles)
      for (const b of roles) {
        const one = effectiveRole({ ...base, space: [u(a)] });
        const two = effectiveRole({ ...base, space: [u(a)], board: [u(b)] });
        expect(two).toBe(maxRole(one, b));
      }
  });
});

describe("expandGroups", () => {
  it("adds local groups that contain one of my groups, one level only", () => {
    const got = expandGroups(
      ["grp_eng"],
      [
        { groupId: "grp_squad", memberGroupId: "grp_eng" },
        { groupId: "grp_outer", memberGroupId: "grp_squad" },
      ],
    );
    expect(got.sort()).toEqual(["grp_eng", "grp_squad"]);
  });
});

describe("canGrant", () => {
  const table: [Role | null, Role, boolean][] = [
    ["owner", "owner", true],
    ["owner", "editor", true],
    ["editor", "editor", true],
    ["editor", "owner", false],
    ["commenter", "viewer", false],
    ["viewer", "viewer", false],
    [null, "viewer", false],
  ];
  it.each(table)("%s gives %s → %s", (actor, role, ok) => expect(canGrant(actor, role)).toBe(ok));
});

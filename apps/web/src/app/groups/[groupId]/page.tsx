// One group: its members; managers of a local group add, remove and delete (spec 04 §6.2).
import { schema } from "@sabbora/db";
import { and, eq, inArray } from "drizzle-orm";
import { ArrowLeft, Trash2 } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "../../../lib/db.ts";
import { groupRoleOf, groupShareCount, loadGroup } from "../../../lib/groups.ts";
import { requireUser } from "../../../lib/session.ts";
import { visibleGroupIds } from "../../../lib/sharing.ts";
import { AppHeader } from "../../app-header.tsx";
import { ConfirmButton } from "../../confirm-button.tsx";
import { Alert, Avatar, Badge, button, Page, PageHeader } from "../../ui.tsx";
import { deleteGroup, removeMember, setMember } from "../actions.ts";
import { MemberPicker } from "../member-picker.tsx";

type Props = { params: Promise<{ groupId: string }>; searchParams: Promise<{ error?: string }> };

export default async function GroupPage({ params, searchParams }: Props) {
  const { groupId } = await params;
  const { error } = await searchParams;
  const { user } = await requireUser(`/groups/${groupId}`);
  const db = getDb();
  const group = await loadGroup(db, groupId);
  if (!group || !(await visibleGroupIds(db, user.id)).has(groupId)) notFound();
  const myRole = await groupRoleOf(db, groupId, user.id);
  const canManage =
    group.source === "local" && (myRole === "manager" || user.instanceRole === "admin");

  const members = await db
    .select()
    .from(schema.groupMembers)
    .where(eq(schema.groupMembers.groupId, groupId));
  const userIds = members.filter((m) => m.memberType === "user").map((m) => m.memberId);
  const groupIds = members.filter((m) => m.memberType === "group").map((m) => m.memberId);
  const [users, groups] = await Promise.all([
    userIds.length
      ? db
          .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
          .from(schema.users)
          .where(inArray(schema.users.id, userIds))
      : [],
    groupIds.length
      ? db
          .select({ id: schema.groups.id, name: schema.groups.name })
          .from(schema.groups)
          .where(and(inArray(schema.groups.id, groupIds)))
      : [],
  ]);
  const name = new Map<string, { name: string; detail: string }>([
    ...users.map((u) => [`user:${u.id}`, { name: u.name, detail: u.email }] as const),
    ...groups.map((g) => [`group:${g.id}`, { name: g.name, detail: "Directory group" }] as const),
  ]);
  const shares = canManage ? await groupShareCount(db, groupId) : 0;

  const managers = members.filter((m) => m.role === "manager").length;

  return (
    <>
      <AppHeader user={user} />
      <Page width="narrow">
        <PageHeader
          before={
            <Link
              href="/groups"
              className="inline-flex w-fit items-center gap-1 text-sm text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden />
              Groups
            </Link>
          }
          title={
            <span className="inline-flex flex-wrap items-center gap-2">
              {group.name}
              {group.source === "idp" && (
                <Badge title="From the company directory (IdP)">Directory</Badge>
              )}
              {group.visibility === "private" && <Badge>Private</Badge>}
            </span>
          }
          description={
            group.source === "idp"
              ? "Members come from the company directory and are updated when people sign in."
              : group.description ||
                `${members.length} ${members.length === 1 ? "member" : "members"} · ${managers} ${managers === 1 ? "manager" : "managers"}`
          }
        />
        {error && <Alert>{error}</Alert>}
        {canManage && <MemberPicker groupId={groupId} action={setMember} />}
        <ul
          className="divide-y divide-stone-100 overflow-hidden rounded-xl border border-stone-200 bg-surface shadow-xs"
          aria-label="Members"
        >
          {members.map((m) => {
            const n = name.get(`${m.memberType}:${m.memberId}`) ?? { name: "Unknown", detail: "" };
            return (
              <li
                key={`${m.memberType}:${m.memberId}`}
                className="flex items-center gap-3 px-4 py-2.5"
                data-testid="group-member"
              >
                <Avatar name={n.name} group={m.memberType === "group"} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-stone-900">
                    {n.name}
                  </span>
                  <span className="block truncate text-xs text-stone-500">{n.detail}</span>
                </span>
                {m.role === "manager" ? (
                  <Badge tone="brand">Manager</Badge>
                ) : (
                  <span className="text-xs text-stone-500">Member</span>
                )}
                {canManage && (
                  <form action={removeMember}>
                    <input type="hidden" name="groupId" value={groupId} />
                    <input type="hidden" name="memberType" value={m.memberType} />
                    <input type="hidden" name="memberId" value={m.memberId} />
                    <button
                      type="submit"
                      className={button("danger", "sm")}
                      aria-label={`Remove ${n.name}`}
                    >
                      Remove
                    </button>
                  </form>
                )}
              </li>
            );
          })}
          {members.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-stone-500">No members yet.</li>
          )}
        </ul>
        {canManage && (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/40 p-4">
            <div>
              <h2 className="text-sm font-medium text-red-900">Delete this group</h2>
              <p className="text-xs text-red-800/80">
                It loses access to everything it was shared with. This can't be undone.
              </p>
            </div>
            <form action={deleteGroup}>
              <input type="hidden" name="groupId" value={groupId} />
              <ConfirmButton
                message={`Delete “${group.name}”? It loses access to ${shares} board${shares === 1 ? "" : "s"}, folder${shares === 1 ? "" : "s"} and space${shares === 1 ? "" : "s"} it was shared with.`}
                className={button("secondary", "md", "border-red-300 text-red-700 hover:bg-red-50")}
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                Delete group
              </ConfirmButton>
            </form>
          </section>
        )}
      </Page>
    </>
  );
}

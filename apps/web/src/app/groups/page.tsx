// Groups you can see (spec 04 §6.2): company-directory groups and local ones.
import { schema } from "@sabbora/db";
import { count, eq, inArray } from "drizzle-orm";
import { ChevronRight, Users } from "lucide-react";
import Link from "next/link";
import { getDb } from "../../lib/db.ts";
import { requireUser } from "../../lib/session.ts";
import { visibleGroupIds } from "../../lib/sharing.ts";
import { AppHeader } from "../app-header.tsx";
import {
  Alert,
  Avatar,
  Badge,
  button,
  cx,
  EmptyState,
  inputClass,
  Page,
  PageHeader,
  selectClass,
} from "../ui.tsx";
import { createGroup } from "./actions.ts";

type Props = { searchParams: Promise<{ error?: string }> };

export default async function GroupsPage({ searchParams }: Props) {
  const { error } = await searchParams;
  const { user } = await requireUser("/groups");
  const db = getDb();
  const ids = [...(await visibleGroupIds(db, user.id))];
  const [groups, sizes, mine] = ids.length
    ? await Promise.all([
        db.select().from(schema.groups).where(inArray(schema.groups.id, ids)),
        db
          .select({ id: schema.groupMembers.groupId, n: count() })
          .from(schema.groupMembers)
          .where(inArray(schema.groupMembers.groupId, ids))
          .groupBy(schema.groupMembers.groupId),
        db
          .select({ id: schema.groupMembers.groupId, role: schema.groupMembers.role })
          .from(schema.groupMembers)
          .where(eq(schema.groupMembers.memberId, user.id)),
      ])
    : [[], [], []];
  const size = new Map(sizes.map((s) => [s.id, s.n]));
  const myRole = new Map(mine.map((m) => [m.id, m.role]));
  groups.sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <AppHeader user={user} />
      <Page width="narrow">
        <PageHeader
          title="Groups"
          description="Share with a whole team at once. Directory groups come from your company's sign-in; local groups are made here."
        />
        {error && <Alert>{error}</Alert>}
        {user.instanceRole !== "guest" && (
          <form
            action={createGroup}
            className="flex flex-wrap gap-2 rounded-xl border border-stone-200 bg-surface p-3 shadow-xs"
          >
            <input
              name="name"
              required
              maxLength={120}
              placeholder="New group name"
              aria-label="Group name"
              className={cx(inputClass, "min-w-48 flex-1")}
            />
            <select name="visibility" aria-label="Who can see it" className={selectClass}>
              <option value="public">Everyone can see it</option>
              <option value="private">Only its members</option>
            </select>
            <button type="submit" className={button("primary")}>
              Create group
            </button>
          </form>
        )}
        {groups.length > 0 ? (
          <ul
            className="divide-y divide-stone-100 overflow-hidden rounded-xl border border-stone-200 bg-surface shadow-xs"
            aria-label="Groups"
          >
            {groups.map((g) => {
              const n = size.get(g.id) ?? 0;
              const role = myRole.get(g.id);
              return (
                <li key={g.id}>
                  <Link
                    href={`/groups/${g.id}`}
                    className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-stone-50"
                  >
                    <Avatar name={g.name} group />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-stone-900">
                          {g.name}
                        </span>
                        {g.source === "idp" && (
                          <Badge title="From the company directory (IdP)">Directory</Badge>
                        )}
                        {g.visibility === "private" && <Badge>Private</Badge>}
                      </span>
                      <span className="block text-xs text-stone-500">
                        {n} {n === 1 ? "member" : "members"}
                        {role === "manager" ? " · you manage it" : role ? " · you're a member" : ""}
                      </span>
                    </span>
                    <ChevronRight className="h-4 w-4 text-stone-400" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState icon={<Users aria-hidden />} title="No groups yet">
            Create one above, or sign in through your company directory to see its groups.
          </EmptyState>
        )}
      </Page>
    </>
  );
}

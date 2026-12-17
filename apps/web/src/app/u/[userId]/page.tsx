// Where an @mention leads (P2.6): who the person is and the groups you share with them.
import { schema } from "@sabbora/db";
import { groupsOf } from "@sabbora/db/access";
import { and, eq, inArray, isNull } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "../../../lib/db.ts";
import { requireUser } from "../../../lib/session.ts";
import { AppHeader } from "../../app-header.tsx";
import { Avatar, Card, Page } from "../../ui.tsx";

type Props = { params: Promise<{ userId: string }> };

export default async function PersonPage({ params }: Props) {
  const { userId } = await params;
  const { user } = await requireUser(`/u/${userId}`);
  const db = getDb();
  const [person] = await db
    .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
    .from(schema.users)
    .where(and(eq(schema.users.id, userId), eq(schema.users.status, "active")))
    .limit(1);
  if (!person) notFound();
  const [mine, theirs] = await Promise.all([groupsOf(db, user.id), groupsOf(db, person.id)]);
  const common = mine.filter((g) => theirs.includes(g));
  const groups = common.length
    ? await db
        .select({ id: schema.groups.id, name: schema.groups.name })
        .from(schema.groups)
        .where(and(inArray(schema.groups.id, common), isNull(schema.groups.deletedAt)))
    : [];

  return (
    <>
      <AppHeader user={user} />
      <Page width="narrow" data-testid="person-page">
        <Card>
          <div className="flex items-center gap-4">
            <Avatar name={person.name} />
            <div className="min-w-0">
              <h1 className="truncate text-2xl font-semibold tracking-tight">{person.name}</h1>
              <p className="truncate text-sm text-stone-500">{person.email}</p>
            </div>
          </div>
          <h2 className="mt-6 text-xs font-semibold tracking-wide text-stone-500 uppercase">
            Groups you share
          </h2>
          {groups.length ? (
            <ul className="mt-2 flex flex-wrap gap-2 text-sm">
              {groups.map((g) => (
                <li key={g.id}>
                  <Link
                    href={`/groups/${g.id}`}
                    className="inline-flex items-center gap-2 rounded-full border border-stone-200 py-1 ps-1 pe-3 hover:border-stone-300 hover:bg-stone-50"
                  >
                    <Avatar name={g.name} group size="sm" />
                    {g.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-stone-500">None</p>
          )}
        </Card>
      </Page>
    </>
  );
}

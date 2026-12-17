import { schema } from "@sabbora/db";
import { count, desc } from "drizzle-orm";
import { getDb } from "../../lib/db.ts";
import { getEnv } from "../../lib/env.ts";
import { requireRoot } from "../../lib/session.ts";
import { LogoutButton } from "../logout-button.tsx";
import { Card, Logo } from "../ui.tsx";

export default async function RootHome() {
  const { root } = await requireRoot();
  const db = getDb();
  const env = getEnv();
  const [[users], [spaces], logs] = await Promise.all([
    db.select({ n: count() }).from(schema.users),
    db.select({ n: count() }).from(schema.spaces),
    db.select().from(schema.auditLogs).orderBy(desc(schema.auditLogs.createdAt)).limit(25),
  ]);

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      <header className="flex items-center justify-between">
        <Logo />
        <div className="flex items-center gap-3 text-sm">
          <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">
            root · {root.email}
          </span>
          <LogoutButton />
        </div>
      </header>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <div className="text-sm text-stone-500">Users</div>
          <div className="text-3xl font-semibold">{users?.n ?? 0}</div>
        </Card>
        <Card>
          <div className="text-sm text-stone-500">Spaces</div>
          <div className="text-3xl font-semibold">{spaces?.n ?? 0}</div>
        </Card>
        <Card>
          <div className="text-sm text-stone-500">Identity provider</div>
          <div className="mt-1 break-all text-sm">{env.OIDC_ISSUER}</div>
        </Card>
      </div>

      <Card>
        <h2 className="mb-3 font-semibold">Audit log (latest 25)</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-stone-500">
              <tr>
                <th className="py-1 pe-4">Time</th>
                <th className="pe-4">Actor</th>
                <th className="pe-4">Action</th>
                <th className="pe-4">Target</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id} className="border-t border-stone-100">
                  <td className="py-1 pe-4 whitespace-nowrap">
                    {l.createdAt.toISOString().replace("T", " ").slice(0, 19)}
                  </td>
                  <td className="pe-4">
                    {l.actorType}
                    {l.actorId ? ` · ${l.actorId}` : ""}
                  </td>
                  <td className="pe-4 font-mono text-xs">{l.action}</td>
                  <td className="pe-4">{l.targetId ?? "—"}</td>
                  <td>{l.ip ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </main>
  );
}

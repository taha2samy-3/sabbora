import { schema } from "@sabbora/db";
import { desc } from "drizzle-orm";
import { Download } from "lucide-react";
import { notFound } from "next/navigation";
import { getDb } from "../../../lib/db.ts";
import { requireUser } from "../../../lib/session.ts";
import { AppHeader } from "../../app-header.tsx";
import { button, Page, PageHeader } from "../../ui.tsx";

export default async function AdminAuditPage() {
  const { user } = await requireUser("/admin/audit");
  if (user.instanceRole !== "admin") notFound();

  const rows = await getDb()
    .select()
    .from(schema.auditLogs)
    .orderBy(desc(schema.auditLogs.createdAt))
    .limit(100);

  return (
    <>
      <AppHeader user={user} />
      <Page>
        <PageHeader
          title="Audit Log"
          description="Security and workspace events (admin only)."
          actions={
            <a href="/api/admin/audit?format=ndjson&limit=500" className={button("secondary")}>
              <Download className="h-4 w-4" aria-hidden />
              Export NDJSON (SIEM)
            </a>
          }
        />
        <div className="overflow-x-auto rounded-xl border border-stone-200 bg-surface">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
              <tr>
                <th className="px-3 py-2 text-start font-medium">Time</th>
                <th className="px-3 py-2 text-start font-medium">Action</th>
                <th className="px-3 py-2 text-start font-medium">Actor</th>
                <th className="px-3 py-2 text-start font-medium">Target</th>
                <th className="px-3 py-2 text-start font-medium">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2 font-mono text-[11px] text-stone-500">
                    {r.createdAt.toISOString()}
                  </td>
                  <td className="px-3 py-2 font-medium text-stone-900">{r.action}</td>
                  <td className="px-3 py-2 text-stone-600">
                    {r.actorType}
                    {r.actorId ? `:${r.actorId.slice(0, 10)}` : ""}
                  </td>
                  <td className="px-3 py-2 text-stone-600">
                    {r.targetType ?? "—"}
                    {r.targetId ? `:${r.targetId.slice(0, 10)}` : ""}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-stone-500">{r.ip ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Page>
    </>
  );
}

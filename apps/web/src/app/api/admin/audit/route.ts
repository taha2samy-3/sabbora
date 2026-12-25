// Admin-only Audit Log API with NDJSON SIEM export (Phase 6).
import { schema } from "@sabbora/db";
import { desc, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { getDb } from "../../../../lib/db.ts";
import { HttpError, handle, requireApiUser } from "../../../../lib/http.ts";

export function GET(req: NextRequest) {
  return handle(async () => {
    const user = await requireApiUser();
    if (user.instanceRole !== "admin") throw new HttpError(403, "admins only");

    const action = req.nextUrl.searchParams.get("action")?.trim() ?? "";
    const format = req.nextUrl.searchParams.get("format") ?? "json";
    const limit = Math.min(500, Math.max(1, Number(req.nextUrl.searchParams.get("limit") ?? 100)));

    const rows = await getDb()
      .select()
      .from(schema.auditLogs)
      .where(action ? eq(schema.auditLogs.action, action) : undefined)
      .orderBy(desc(schema.auditLogs.createdAt))
      .limit(limit);

    if (format === "ndjson") {
      const lines = rows.map((r) => JSON.stringify({ ...r, createdAt: r.createdAt.toISOString() }));
      return new Response(`${lines.join("\n")}\n`, {
        headers: {
          "content-type": "application/x-ndjson; charset=utf-8",
          "content-disposition": 'attachment; filename="sabbora-audit.ndjson"',
          "cache-control": "no-store",
        },
      });
    }
    return Response.json({ logs: rows }, { headers: { "cache-control": "no-store" } });
  });
}

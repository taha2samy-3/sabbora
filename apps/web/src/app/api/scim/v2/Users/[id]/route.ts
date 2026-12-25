// Minimal SCIM 2.0 User resource endpoint (GET/PATCH/DELETE).
import { schema } from "@sabbora/db";
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { safeEqual } from "../../../../../../lib/crypto.ts";
import { getDb } from "../../../../../../lib/db.ts";
import { getEnv } from "../../../../../../lib/env.ts";

type Ctx = { params: Promise<{ id: string }> };

function checkScim(req: NextRequest): Response | null {
  const token = getEnv().SCIM_BEARER_TOKEN;
  if (!token) return Response.json({ detail: "SCIM disabled" }, { status: 503 });
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  if (!m?.[1] || !safeEqual(m[1], token)) {
    return Response.json({ detail: "Unauthorized" }, { status: 401 });
  }
  return null;
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const deny = checkScim(req);
  if (deny) return deny;
  const { id } = await params;
  const [u] = await getDb().select().from(schema.users).where(eq(schema.users.id, id)).limit(1);
  if (!u) return Response.json({ detail: "Not found" }, { status: 404 });
  return Response.json({
    id: u.id,
    userName: u.email,
    displayName: u.name,
    active: u.status === "active",
  });
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const deny = checkScim(req);
  if (deny) return deny;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as {
    Operations?: { op?: string; path?: string; value?: unknown }[];
  };
  const db = getDb();
  for (const op of body.Operations ?? []) {
    if (op.path === "active" && typeof op.value === "boolean") {
      await db
        .update(schema.users)
        .set({
          status: op.value ? "active" : "deactivated",
          deactivatedAt: op.value ? null : new Date(),
        })
        .where(eq(schema.users.id, id));
    }
  }
  return Response.json({ id, ok: true });
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const deny = checkScim(req);
  if (deny) return deny;
  const { id } = await params;
  await getDb()
    .update(schema.users)
    .set({ status: "deactivated", deactivatedAt: new Date() })
    .where(eq(schema.users.id, id));
  return new Response(null, { status: 204 });
}

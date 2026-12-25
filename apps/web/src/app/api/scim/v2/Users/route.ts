// Minimal SCIM 2.0 Users endpoint (RFC 7643/7644). Disabled safely (503) unless SCIM_BEARER_TOKEN is set.
import { schema } from "@sabbora/db";
import { newId } from "@sabbora/shared";
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { safeEqual } from "../../../../../lib/crypto.ts";
import { getDb } from "../../../../../lib/db.ts";
import { getEnv } from "../../../../../lib/env.ts";

function checkScim(req: NextRequest): Response | null {
  const token = getEnv().SCIM_BEARER_TOKEN;
  if (!token) return Response.json({ detail: "SCIM disabled" }, { status: 503 });
  const auth = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m?.[1] || !safeEqual(m[1], token)) {
    return Response.json({ detail: "Unauthorized" }, { status: 401 });
  }
  return null;
}

const createScimUser = z.object({
  userName: z.email(),
  displayName: z.string().min(1).max(200).optional(),
  active: z.boolean().default(true),
});

export async function GET(req: NextRequest) {
  const deny = checkScim(req);
  if (deny) return deny;
  const users = await getDb().select().from(schema.users).limit(200);
  return Response.json({
    schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
    totalResults: users.length,
    Resources: users.map((u) => ({
      id: u.id,
      userName: u.email,
      displayName: u.name,
      active: u.status === "active",
    })),
  });
}

export async function POST(req: NextRequest) {
  const deny = checkScim(req);
  if (deny) return deny;
  const body = createScimUser.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ detail: "Invalid SCIM user" }, { status: 400 });
  const db = getDb();
  const [existing] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, body.data.userName))
    .limit(1);
  if (existing) {
    return Response.json({ id: existing.id, userName: existing.email }, { status: 409 });
  }
  const id = newId("user");
  await db.insert(schema.users).values({
    id,
    email: body.data.userName,
    name: body.data.displayName ?? body.data.userName.split("@")[0] ?? "User",
    status: body.data.active ? "active" : "deactivated",
  });
  return Response.json(
    {
      id,
      userName: body.data.userName,
      active: body.data.active,
    },
    { status: 201 },
  );
}

// Share dialog API for boards and folders (spec 04 §6.3, ADR 0030).
import { SPACE_ROLES } from "@sabbora/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../lib/http.ts";
import {
  createShareLink,
  revokeShareLink,
  type ShareTarget,
  setGeneralAccess,
  setShare,
  shareState,
  whoHasAccess,
} from "../../../../../lib/sharing.ts";

type Ctx = { params: Promise<{ kind: string; id: string }> };

const role = z.enum(SPACE_ROLES);
const action = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("set"),
    principalType: z.enum(["user", "group"]),
    principalId: z.string().min(1).max(64),
    role: role.nullable(),
  }),
  z.object({
    action: z.literal("general"),
    value: z.enum(["restricted", "viewer", "commenter", "editor"]),
  }),
  z.object({
    action: z.literal("link"),
    role: z.enum(["viewer", "commenter", "editor"]),
    days: z.number().int().min(1).max(365),
  }),
  z.object({ action: z.literal("revoke-link"), linkId: z.string().min(1).max(64) }),
]);

async function target(params: Ctx["params"]): Promise<ShareTarget> {
  const { kind, id } = await params;
  if (kind !== "scene" && kind !== "collection") throw new HttpError(404, "not found");
  return { kind, id };
}

export function GET(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const t = await target(params);
    if (req.nextUrl.searchParams.get("who") === "1") {
      if (t.kind !== "scene") throw new HttpError(400, "boards only");
      return Response.json(await whoHasAccess(getDb(), user, t.id));
    }
    return Response.json(await shareState(getDb(), user, t));
  });
}

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const t = await target(params);
    const parsed = action.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 4_000))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid request");
    const a = parsed.data;
    const db = getDb();
    if (a.action === "set") {
      await setShare(
        db,
        user,
        t,
        { principalType: a.principalType, principalId: a.principalId },
        a.role,
      );
    } else {
      if (t.kind !== "scene") throw new HttpError(400, "boards only");
      if (a.action === "general") await setGeneralAccess(db, user, t.id, a.value);
      else if (a.action === "revoke-link") await revokeShareLink(db, user, t.id, a.linkId);
      else {
        const link = await createShareLink(db, user, t.id, a.role, a.days);
        return Response.json({ link, state: await shareState(db, user, t) });
      }
    }
    return Response.json({ state: await shareState(db, user, t) });
  });
}

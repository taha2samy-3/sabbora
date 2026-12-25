// List soft-deleted boards and folders inside a space.
import type { NextRequest } from "next/server";
import { getDb } from "../../../../../lib/db.ts";
import { handle, requireApiUser } from "../../../../../lib/http.ts";
import { listTrashOp } from "../../../../../lib/workspace-ops.ts";

type Ctx = { params: Promise<{ spaceId: string }> };

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { spaceId } = await params;
    const trash = await listTrashOp(getDb(), { user, scope: "read" }, spaceId);
    return Response.json(trash, { headers: { "cache-control": "no-store" } });
  });
}

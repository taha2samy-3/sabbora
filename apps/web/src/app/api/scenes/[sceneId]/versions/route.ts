// Version history endpoints for the board sidebar (uses existing scene_versions table & ops).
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
import { createCheckpointOp, listVersionsOp } from "../../../../../lib/mcp/board-ops.ts";

type Ctx = { params: Promise<{ sceneId: string }> };

const createSchema = z.object({
  label: z.string().trim().min(1).max(200),
});

export function GET(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { sceneId } = await params;
    const rawLimit = Number.parseInt(req.nextUrl.searchParams.get("limit") ?? "40", 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 40;
    const versions = await listVersionsOp(getDb(), { user, scope: "read" }, sceneId, limit);
    return Response.json({ versions }, { headers: { "cache-control": "no-store" } });
  });
}

export function POST(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { sceneId } = await params;
    const parsed = createSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 16_000))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid checkpoint label");
    const created = await createCheckpointOp(
      getDb(),
      { user, scope: "write" },
      sceneId,
      parsed.data.label,
      "manual",
    );
    return Response.json(created, { status: 201 });
  });
}

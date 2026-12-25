// Folder rules & style defaults endpoint (reused by both UI and AI/MCP workspace-ops).
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "../../../../../../../lib/db.ts";
import {
  assertSameOrigin,
  HttpError,
  handle,
  readBody,
  requireApiUser,
} from "../../../../../../../lib/http.ts";
import { getFolderContextOp, setFolderContextOp } from "../../../../../../../lib/workspace-ops.ts";

type Ctx = { params: Promise<{ spaceId: string; folderId: string }> };

const contextSchema = z.object({
  rulesMd: z.string().max(20_000).optional(),
  styleDefaults: z
    .object({
      font: z.enum(["hand", "normal", "code"]).optional(),
      dir: z.enum(["auto", "ltr", "rtl"]).optional(),
      look: z.enum(["hand-drawn", "clean"]).optional(),
      gridSize: z.number().int().min(4).max(200).optional(),
      naming: z.string().max(300).optional(),
    })
    .optional(),
});

export function GET(_req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    const user = await requireApiUser();
    const { folderId } = await params;
    const ctx = await getFolderContextOp(getDb(), { user, scope: "read" }, folderId);
    return Response.json(ctx, { headers: { "cache-control": "no-store" } });
  });
}

export function PUT(req: NextRequest, { params }: Ctx) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    const { folderId } = await params;
    const parsed = contextSchema.safeParse(
      JSON.parse(new TextDecoder().decode(await readBody(req, 64_000))),
    );
    if (!parsed.success) throw new HttpError(400, "invalid folder settings");
    const updated = await setFolderContextOp(
      getDb(),
      { user, scope: "write" },
      folderId,
      parsed.data,
    );
    return Response.json(updated);
  });
}

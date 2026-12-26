// POST /api/docs/daily — opens or creates today's YYYY-MM-DD note in Personal Space/Daily.
import type { NextRequest } from "next/server";
import { z } from "zod";
import { audit } from "../../../../lib/audit.ts";
import { ensureDailyNote } from "../../../../lib/daily-note.ts";
import { getDb } from "../../../../lib/db.ts";
import { assertSameOrigin, handle, readBody, requireApiUser } from "../../../../lib/http.ts";
import { clientIp } from "../../../../lib/request-info.ts";

const bodySchema = z
  .object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .optional();

export function POST(req: NextRequest) {
  return handle(async () => {
    assertSameOrigin(req);
    const user = await requireApiUser();
    let dateInput: string | undefined;
    try {
      const raw = await readBody(req, 512);
      if (raw.byteLength > 0) {
        const parsed = bodySchema.safeParse(JSON.parse(new TextDecoder().decode(raw)));
        if (parsed.success) dateInput = parsed.data?.date;
      }
    } catch {
      // Allow empty POST body (falls back to UTC date).
    }

    const db = getDb();
    const res = await ensureDailyNote(db, user, dateInput);
    if (res.created) {
      void audit(db, {
        actorType: "user",
        actorId: user.id,
        action: "scene.created",
        targetType: "scene",
        targetId: res.id,
        metadata: { kind: "doc", daily: true },
        ip: clientIp(req.headers),
      }).catch(() => undefined);
    }

    return Response.json(res, { status: res.created ? 201 : 200 });
  });
}

// Who is signed in: the Teams tab asks before deciding to show "Sign in" (ADR 0033).
import { handle, requireApiUser } from "../../../lib/http.ts";

export function GET() {
  return handle(async () => {
    const user = await requireApiUser();
    return Response.json({ id: user.id, name: user.name });
  });
}

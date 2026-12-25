import { getDb } from "../../lib/db.ts";
import { requireUser } from "../../lib/session.ts";
import { listSpacesForUser } from "../../lib/workspace-ops.ts";
import { AppHeader } from "../app-header.tsx";
import { GraphView } from "./graph-view.tsx";

export default async function GraphPage() {
  const { user } = await requireUser("/graph");
  const spaces = await listSpacesForUser(getDb(), user);
  return (
    <>
      <AppHeader user={user} />
      <GraphView
        spaces={spaces.map((s) => ({
          id: s.id,
          name: s.type === "personal" ? "Personal space" : s.name,
        }))}
      />
    </>
  );
}

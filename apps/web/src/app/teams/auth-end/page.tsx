// The end of the Teams auth popup: hand the tab a one-time code for this session (ADR 0033).
import { notFound } from "next/navigation";
import { getEnv } from "../../../lib/env.ts";
import { requireUser } from "../../../lib/session.ts";
import { createHandoff } from "../../../lib/teams-auth.ts";
import { NotifySuccess } from "./notify.tsx";

export const dynamic = "force-dynamic";

export default async function TeamsAuthEnd() {
  if (!getEnv().TEAMS_ENABLED) notFound();
  const { session } = await requireUser("/teams/auth-end");
  const code = await createHandoff(session.id);
  return <NotifySuccess code={code} />;
}

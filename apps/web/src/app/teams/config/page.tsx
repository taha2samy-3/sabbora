// The configuration page of a Teams tab: pick the board to pin (ADR 0033).
import { notFound } from "next/navigation";
import { getEnv } from "../../../lib/env.ts";
import { TeamsConfig } from "./config.tsx";

// TEAMS_ENABLED is read when the page is served, not when the image is built
export const dynamic = "force-dynamic";

export default function TeamsConfigPage() {
  if (!getEnv().TEAMS_ENABLED) notFound();
  return <TeamsConfig />;
}

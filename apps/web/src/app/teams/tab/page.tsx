// The Teams tab (personal app or a pinned board): open the board, or the boards list (ADR 0033).
import { notFound } from "next/navigation";
import { getEnv } from "../../../lib/env.ts";
import { tabTarget } from "../../../lib/teams.ts";
import { TeamsTab } from "./tab.tsx";

type Props = { searchParams: Promise<{ board?: string }> };

// TEAMS_ENABLED is read when the page is served, not when the image is built
export const dynamic = "force-dynamic";

export default async function TeamsTabPage({ searchParams }: Props) {
  if (!getEnv().TEAMS_ENABLED) notFound();
  const { board } = await searchParams;
  return <TeamsTab target={tabTarget(typeof board === "string" ? board : null)} />;
}

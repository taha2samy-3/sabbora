import { redirect } from "next/navigation";
import { getDb } from "../lib/db.ts";
import { ensurePersonalSpace } from "../lib/provision.ts";
import { requireUser } from "../lib/session.ts";

/** Home = your personal space (spec 04 §6.1). */
export default async function Home() {
  const { user } = await requireUser("/");
  redirect(`/spaces/${await ensurePersonalSpace(getDb(), user.id)}`);
}

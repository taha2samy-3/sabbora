import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "../../lib/db.ts";
import { getEnv } from "../../lib/env.ts";
import { clientIp, ipAllowed } from "../../lib/request-info.ts";
import { bootstrapTokenValid, getRoot } from "../../lib/root.ts";
import { SetupForm } from "../root/forms.tsx";
import { Alert, Card, Logo, Shell } from "../ui.tsx";

export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  await connection(); // request-time only: never prerender (needs env + client IP)
  const env = getEnv();
  if (!env.ROOT_LOGIN_ENABLED || !ipAllowed(clientIp(await headers()), env.ROOT_ALLOWED_IPS))
    notFound();
  const { token = "" } = await searchParams;
  const valid = bootstrapTokenValid(await getRoot(getDb()), token);
  return (
    <Shell>
      <Logo />
      <Card className="flex flex-col gap-4">
        <h1 className="font-semibold">Set the root password</h1>
        {valid ? (
          <SetupForm token={token} />
        ) : (
          <Alert>
            This setup link is invalid or expired. Run <code>mise run root:reset</code> to get a new
            one.
          </Alert>
        )}
      </Card>
    </Shell>
  );
}

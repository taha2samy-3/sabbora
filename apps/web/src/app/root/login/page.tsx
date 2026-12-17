import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { getEnv } from "../../../lib/env.ts";
import { clientIp, ipAllowed } from "../../../lib/request-info.ts";
import { getCurrentSession } from "../../../lib/session.ts";
import { Alert, Card, Logo, Shell } from "../../ui.tsx";
import { RootLoginForm } from "../forms.tsx";

export default async function RootLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string }>;
}) {
  await connection(); // request-time only: never prerender (needs env + client IP)
  const env = getEnv();
  if (!env.ROOT_LOGIN_ENABLED || !ipAllowed(clientIp(await headers()), env.ROOT_ALLOWED_IPS))
    notFound();
  if ((await getCurrentSession())?.kind === "root") redirect("/root");
  const { setup } = await searchParams;
  return (
    <Shell>
      <Logo />
      <Card className="flex flex-col gap-4">
        <div>
          <h1 className="font-semibold">Root sign-in</h1>
          <p className="text-sm text-stone-500">
            Break-glass account for setup and emergencies. Everyone else signs in with the company
            IdP.
          </p>
        </div>
        {setup && (
          <Alert tone="info">Password set. Sign in, then enroll your authenticator app.</Alert>
        )}
        <RootLoginForm />
      </Card>
    </Shell>
  );
}

import { redirect } from "next/navigation";
import { getCurrentSession } from "../../lib/session.ts";
import { Alert, buttonClass, Card, Logo, Shell } from "../ui.tsx";

const ERRORS: Record<string, string> = {
  idp_unreachable:
    "The identity provider is unreachable. Try again in a moment or contact your administrator.",
  flow_expired: "The sign-in took too long or was opened in another browser. Please try again.",
  idp_denied: "Sign-in was cancelled at the identity provider.",
  callback_failed: "Sign-in could not be verified. Please try again.",
  not_in_allowed_groups:
    "Your account is not allowed to use Sabbora. Ask your administrator for access.",
  deactivated: "Your Sabbora account is deactivated. Contact your administrator.",
};

type Props = { searchParams: Promise<{ error?: string; loggedOut?: string; returnTo?: string }> };

export default async function LoginPage({ searchParams }: Props) {
  const { error, loggedOut, returnTo } = await searchParams;
  if (await getCurrentSession()) redirect("/");
  // Single IdP: go straight there unless we have something to tell the user (spec 04 §2.2)
  if (!error && !loggedOut)
    redirect(`/auth/login${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}`);

  return (
    <Shell>
      <Logo />
      <Card className="flex flex-col gap-4">
        {error && <Alert>{ERRORS[error] ?? "Sign-in failed. Please try again."}</Alert>}
        {loggedOut && <Alert tone="info">You have been signed out.</Alert>}
        <a className={buttonClass} href="/auth/login">
          Sign in with your company account
        </a>
      </Card>
    </Shell>
  );
}

import { schema } from "@sabbora/db";
import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { getDb } from "../../../lib/db.ts";
import { getEnv } from "../../../lib/env.ts";
import { newTotpSecret, openTotpSecret, sealTotpSecret, totpUri } from "../../../lib/root.ts";
import { requireRoot } from "../../../lib/session.ts";
import { Card, Logo, Shell } from "../../ui.tsx";
import { TotpForm } from "../forms.tsx";

export default async function TotpPage() {
  const { root, session } = await requireRoot({ allowEnrollment: true });
  if (session.scope === "full") redirect("/root");
  const env = getEnv();

  // pending (unconfirmed) secret: generated once, shown until confirmed
  let secret =
    root.totpSecretEnc && !root.totpConfirmedAt
      ? openTotpSecret(root.totpSecretEnc, env.APP_ENCRYPTION_KEY)
      : null;
  if (!secret) {
    secret = newTotpSecret();
    await getDb()
      .update(schema.rootAccounts)
      .set({ totpSecretEnc: sealTotpSecret(secret, env.APP_ENCRYPTION_KEY), totpConfirmedAt: null })
      .where(eq(schema.rootAccounts.id, root.id));
  }
  const qr = await QRCode.toDataURL(totpUri(root.email, secret), { margin: 1, width: 200 });

  return (
    <Shell>
      <Logo />
      <Card className="flex flex-col gap-4">
        <h1 className="font-semibold">Enroll an authenticator app</h1>
        <p className="text-sm text-stone-500">
          TOTP is required for the root account. Scan the code with any authenticator app, then
          enter the 6-digit code.
        </p>
        {/* biome-ignore lint/performance/noImgElement: data URL, no optimization needed */}
        <img src={qr} alt="TOTP QR code" width={200} height={200} className="self-center" />
        <code className="break-all rounded bg-stone-100 p-2 text-center text-xs">{secret}</code>
        <TotpForm />
      </Card>
    </Shell>
  );
}

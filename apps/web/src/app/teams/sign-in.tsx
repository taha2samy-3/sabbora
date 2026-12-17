"use client";
// "Sign in" inside a Teams tab, and the message when the page is opened outside Teams.
import { useState } from "react";
import { signInWithPopup } from "./teams-client.ts";

export function TeamsSignIn({ onDone, inTeams }: { onDone: () => void; inTeams: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!inTeams)
    return (
      <p className="text-sm text-stone-600" data-testid="teams-outside">
        This page is the Sabbora tab for Microsoft Teams. Open{" "}
        <a href="/" className="text-[#6965db] underline">
          Sabbora
        </a>{" "}
        directly instead.
      </p>
    );
  return (
    <div className="flex flex-col items-center gap-3">
      <p className="text-sm text-stone-600">Sign in to see your boards here.</p>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await signInWithPopup();
            onDone();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
        className="rounded-lg bg-[#6965db] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {busy ? "Signing in…" : "Sign in"}
      </button>
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
}

"use client";
import { useCallback, useEffect, useState } from "react";
import { TeamsSignIn } from "../sign-in.tsx";
import { signedIn, teams } from "../teams-client.ts";

export function TeamsTab({ target }: { target: string }) {
  const [state, setState] = useState<"loading" | "sign-in" | "outside">("loading");
  const go = useCallback(async () => {
    const inTeams = (await teams()) !== null;
    if (await signedIn()) location.replace(target);
    else setState(inTeams ? "sign-in" : "outside");
  }, [target]);
  useEffect(() => void go(), [go]);
  return (
    <main className="flex min-h-dvh items-center justify-center p-6" data-testid="teams-tab">
      {state === "loading" ? (
        <p className="text-sm text-stone-500">Opening Sabbora…</p>
      ) : (
        <TeamsSignIn inTeams={state === "sign-in"} onDone={() => void go()} />
      )}
    </main>
  );
}

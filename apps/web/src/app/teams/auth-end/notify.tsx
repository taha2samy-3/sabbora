"use client";
import { useEffect, useState } from "react";
import { teams } from "../teams-client.ts";

export function NotifySuccess({ code }: { code: string }) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void teams().then((t) => {
      if (!t) return setError("This window belongs to Microsoft Teams sign-in.");
      t.authentication.notifySuccess(code);
    });
  }, [code]);
  return (
    <main className="flex min-h-dvh items-center justify-center p-6 text-sm text-stone-600">
      {error ?? "Signed in. You can close this window."}
    </main>
  );
}

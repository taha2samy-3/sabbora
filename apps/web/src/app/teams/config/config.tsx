"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { TeamsSignIn } from "../sign-in.tsx";
import { signedIn, teams } from "../teams-client.ts";

type Board = { id: string; label: string; detail: string };

export function TeamsConfig() {
  const [state, setState] = useState<"loading" | "sign-in" | "outside" | "ready">("loading");
  const [q, setQ] = useState("");
  const [boards, setBoards] = useState<Board[]>([]);
  const [picked, setPicked] = useState<Board | null>(null);
  const pickedRef = useRef<Board | null>(null);
  pickedRef.current = picked;

  const start = useCallback(async () => {
    const t = await teams();
    if (!(await signedIn())) return setState(t ? "sign-in" : "outside");
    setState("ready");
    if (!t) return;
    t.pages.config.registerOnSaveHandler((save) => {
      const b = pickedRef.current;
      if (!b) return save.notifyFailure("Pick a board");
      t.pages.config
        .setConfig({
          entityId: b.id,
          contentUrl: `${location.origin}/teams/tab?board=${b.id}`,
          websiteUrl: `${location.origin}/s/${b.id}`,
          suggestedDisplayName: b.label.slice(0, 100),
        })
        .then(
          () => save.notifySuccess(),
          (e: Error) => save.notifyFailure(e.message),
        );
    });
  }, []);
  useEffect(() => void start(), [start]);

  useEffect(() => {
    if (state !== "ready") return;
    const timer = setTimeout(async () => {
      const res = await fetch(`/api/search/targets?kind=board&q=${encodeURIComponent(q)}`);
      if (res.ok) setBoards(((await res.json()) as { results: Board[] }).results);
    }, 200);
    return () => clearTimeout(timer);
  }, [q, state]);

  useEffect(() => {
    void teams().then((t) => t?.pages.config.setValidityState(picked !== null));
  }, [picked]);

  if (state === "loading") return <p className="p-6 text-sm text-stone-500">Loading…</p>;
  if (state !== "ready")
    return (
      <main className="flex min-h-dvh items-center justify-center p-6">
        <TeamsSignIn inTeams={state === "sign-in"} onDone={() => void start()} />
      </main>
    );
  return (
    <main className="mx-auto flex max-w-lg flex-col gap-3 p-6" data-testid="teams-config">
      <h1 className="text-lg font-semibold">Pin a Sabbora board</h1>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search your boards"
        aria-label="Search your boards"
        className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
      />
      <ul className="flex flex-col gap-1">
        {boards.map((b) => (
          <li key={b.id}>
            <button
              type="button"
              aria-pressed={picked?.id === b.id}
              onClick={() => setPicked(b)}
              className={`w-full rounded-lg px-3 py-2 text-left text-sm ${
                picked?.id === b.id ? "bg-[#e0dfff]" : "hover:bg-stone-100"
              }`}
            >
              {b.label} <span className="text-xs text-stone-500">{b.detail}</span>
            </button>
          </li>
        ))}
        {boards.length === 0 && <li className="text-sm text-stone-500">No boards found</li>}
      </ul>
    </main>
  );
}

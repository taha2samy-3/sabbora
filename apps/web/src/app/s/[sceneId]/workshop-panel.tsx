"use client";
// Live Workshop tools (Timer, Voting, Reactions) inside the board editor (Phase 4B).
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { Pause, Play, RotateCcw, ThumbsUp, Timer, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { button, cx } from "../../ui.tsx";

type WorkshopState = {
  timerDurationSec: number;
  timerEndsAt: string | null;
  timerRunning: boolean;
  votingOpen: boolean;
  votesPerUser: number;
  totals: Record<string, number>;
  mine: Record<string, number>;
  myTotal: number;
};

const REACTIONS = ["👍", "🔥", "❤️", "🎉", "❓"];

export function WorkshopPanel({
  api,
  sceneId,
  canEdit,
  canComment,
  onClose,
}: {
  api: ExcalidrawImperativeAPI | null;
  sceneId: string;
  canEdit: boolean;
  canComment: boolean;
  onClose: () => void;
}) {
  const [state, setState] = useState<WorkshopState | null>(null);
  const [remaining, setRemaining] = useState(300);
  const [duration, setDuration] = useState(300);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [burst, setBurst] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/scenes/${sceneId}/workshop`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as WorkshopState;
    setState(data);
    setDuration(data.timerDurationSec);
  }, [sceneId]);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(id);
  }, [load]);

  useEffect(() => {
    if (!state?.timerRunning || !state.timerEndsAt) {
      setRemaining(state?.timerDurationSec ?? duration);
      return;
    }
    const tick = () => {
      const left = Math.max(
        0,
        Math.round((Date.parse(state.timerEndsAt ?? "") - Date.now()) / 1000),
      );
      setRemaining(left);
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [state, duration]);

  useEffect(() => {
    if (!api) return;
    const poll = () => {
      const sel = Object.keys(api.getAppState().selectedElementIds ?? {}).find(
        (k) => api.getAppState().selectedElementIds?.[k],
      );
      setSelectedId(sel ?? null);
    };
    poll();
    const id = window.setInterval(poll, 600);
    return () => window.clearInterval(id);
  }, [api]);

  const send = async (payload: Record<string, unknown>) => {
    setError(null);
    const res = await fetch(`/api/scenes/${sceneId}/workshop`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setError(err.error ?? "Action failed");
      return;
    }
    setState((await res.json()) as WorkshopState);
  };

  const mm = String(Math.floor(remaining / 60)).padStart(2, "0");
  const ss = String(remaining % 60).padStart(2, "0");

  return (
    <div
      data-testid="workshop-panel"
      className="absolute end-3 top-14 z-40 w-72 rounded-xl border border-stone-200 bg-surface p-3 text-xs text-stone-800 shadow-xl"
    >
      <div className="mb-2 flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 font-semibold text-stone-900">
          <Timer className="h-4 w-4 text-brand" aria-hidden />
          Workshop
        </span>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded px-1.5 py-0.5 text-stone-500 hover:bg-stone-100"
        >
          Close
        </button>
      </div>

      {/* Timer */}
      <div className="mb-3 rounded-lg border border-stone-200 bg-stone-50 p-2.5 text-center">
        <div
          data-testid="workshop-timer-readout"
          className="font-mono text-2xl font-bold tabular-nums"
        >
          {mm}:{ss}
        </div>
        {canEdit && (
          <div className="mt-2 flex items-center justify-center gap-1.5">
            <select
              aria-label="Timer duration"
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              className="rounded border border-stone-200 bg-surface px-1.5 py-1 text-[11px]"
            >
              <option value={60}>1 min</option>
              <option value={180}>3 min</option>
              <option value={300}>5 min</option>
              <option value={600}>10 min</option>
            </select>
            <button
              type="button"
              data-testid="workshop-timer-toggle"
              onClick={() =>
                void send({ action: "timer", running: !state?.timerRunning, durationSec: duration })
              }
              className={button("primary", "sm", "h-7 px-2")}
            >
              {state?.timerRunning ? (
                <Pause className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden />
              )}
              {state?.timerRunning ? "Pause" : "Start"}
            </button>
            <button
              type="button"
              aria-label="Reset timer"
              onClick={() => void send({ action: "timer", running: false, durationSec: duration })}
              className={button("ghost", "sm", "h-7 w-7 p-0")}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        )}
      </div>

      {/* Voting */}
      <div className="mb-3 space-y-2 border-t border-stone-200 pt-2.5">
        <div className="flex items-center justify-between">
          <span className="font-medium">Voting {state?.votingOpen ? "(Open)" : "(Closed)"}</span>
          <span className="text-[11px] text-stone-500">
            {state?.myTotal ?? 0}/{state?.votesPerUser ?? 3} used
          </span>
        </div>
        {canEdit && (
          <div className="flex gap-1.5">
            <button
              type="button"
              data-testid="workshop-voting-toggle"
              onClick={() =>
                void send({ action: "voting", open: !state?.votingOpen, votesPerUser: 3 })
              }
              className={button(state?.votingOpen ? "secondary" : "primary", "sm", "flex-1")}
            >
              {state?.votingOpen ? "End voting" : "Start voting"}
            </button>
            <button
              type="button"
              aria-label="Clear votes"
              onClick={() => void send({ action: "clear_votes" })}
              className={button("ghost", "sm", "h-8 w-8 p-0")}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        )}
        {state?.votingOpen && canComment && (
          <div className="flex items-center justify-between gap-2 rounded bg-stone-50 px-2 py-1.5">
            <span className="truncate text-[11px] text-stone-600">
              {selectedId ? `Selected: ${selectedId.slice(0, 8)}` : "Select a shape to vote"}
            </span>
            <button
              type="button"
              disabled={!selectedId}
              onClick={() =>
                selectedId && void send({ action: "vote", elementId: selectedId, delta: 1 })
              }
              className={button("primary", "sm", "h-6 px-2 text-[11px]")}
            >
              <ThumbsUp className="h-3 w-3" aria-hidden />
              Vote
            </button>
          </div>
        )}
        {state && Object.keys(state.totals).length > 0 && (
          <ul className="space-y-1 text-[11px]">
            {Object.entries(state.totals)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 5)
              .map(([elId, total]) => (
                <li
                  key={elId}
                  className="flex items-center justify-between rounded bg-stone-50 px-2 py-1"
                >
                  <span className="font-mono text-stone-600">{elId.slice(0, 10)}</span>
                  <span className="font-semibold text-brand">{total}</span>
                </li>
              ))}
          </ul>
        )}
      </div>

      {/* Reactions */}
      <div className="flex items-center justify-between border-t border-stone-200 pt-2">
        {REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => {
              setBurst(emoji);
              window.setTimeout(() => setBurst(null), 900);
            }}
            className={cx(
              "cursor-pointer rounded-lg px-2 py-1 text-base transition-transform hover:scale-125 hover:bg-stone-100",
              burst === emoji && "scale-125 bg-brand-soft",
            )}
          >
            {emoji}
          </button>
        ))}
      </div>
      {error && <p className="mt-2 text-[11px] text-red-600">{error}</p>}
    </div>
  );
}

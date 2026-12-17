"use client";
import { useActionState } from "react";
import { button, cx, inputClass, selectClass } from "../ui.tsx";
import { createToken, type NewTokenState } from "./actions.ts";

export function NewToken({ maxDays, mcpUrl }: { maxDays: number; mcpUrl: string }) {
  const [state, action, pending] = useActionState<NewTokenState, FormData>(createToken, {});
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex min-w-48 flex-1 flex-col gap-1.5">
          <span className="text-xs font-medium text-stone-600">Name</span>
          <input
            name="name"
            required
            maxLength={100}
            placeholder="Claude on my laptop"
            className={inputClass}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-stone-600">Access</span>
          <select name="scope" defaultValue="write" className={selectClass}>
            <option value="write">Read and write</option>
            <option value="read">Read only</option>
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-stone-600">Expires in (days)</span>
          <input
            name="days"
            type="number"
            min={1}
            max={maxDays}
            defaultValue={Math.min(30, maxDays)}
            className={cx(inputClass, "w-28")}
          />
        </label>
        <button type="submit" disabled={pending} className={button("primary")}>
          Create token
        </button>
      </form>
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
      {state.token && (
        <div
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm"
          data-testid="new-token"
        >
          <p className="font-medium">Copy the token now. It won't be shown again.</p>
          <code
            className="mt-2 block break-all rounded bg-surface p-2"
            data-testid="new-token-value"
          >
            {state.token}
          </code>
          <p className="mt-3 text-xs text-stone-600">Claude Code:</p>
          <code className="mt-1 block break-all rounded bg-surface p-2 text-xs">
            {`claude mcp add --transport http sabbora ${mcpUrl} --header "Authorization: Bearer ${state.token}"`}
          </code>
        </div>
      )}
    </div>
  );
}

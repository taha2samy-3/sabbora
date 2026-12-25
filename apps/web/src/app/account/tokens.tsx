"use client";
import { useActionState } from "react";
import { button, cx, inputClass, selectClass } from "../ui.tsx";
import { createToken, type NewTokenState } from "./actions.ts";

export type ScopeOption = { id: string; label: string; detail?: string };

export function NewToken({
  maxDays,
  mcpUrl,
  spaces = [],
  folders = [],
  boards = [],
}: {
  maxDays: number;
  mcpUrl: string;
  spaces?: ScopeOption[];
  folders?: ScopeOption[];
  boards?: ScopeOption[];
}) {
  const [state, action, pending] = useActionState<NewTokenState, FormData>(createToken, {});
  const hasScopes = spaces.length > 0 || folders.length > 0 || boards.length > 0;
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex flex-col gap-3 text-sm">
        <div className="flex flex-wrap items-end gap-3">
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
        </div>

        {hasScopes && (
          <details className="rounded-lg border border-stone-200 bg-stone-50/60 px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium text-stone-700">
              Limit scope (optional — leave unchecked for all boards you can access)
            </summary>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {spaces.length > 0 && (
                <fieldset className="flex flex-col gap-1">
                  <legend className="mb-1 text-[11px] font-semibold text-stone-600 uppercase">
                    Spaces
                  </legend>
                  <div className="flex max-h-36 flex-col gap-1 overflow-y-auto rounded-md border border-stone-200 bg-surface p-2">
                    {spaces.map((s) => (
                      <label key={s.id} className="flex items-center gap-2 text-xs text-stone-700">
                        <input
                          type="checkbox"
                          name="allowedSpaceIds"
                          value={s.id}
                          className="accent-brand"
                        />
                        <span className="truncate">{s.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {folders.length > 0 && (
                <fieldset className="flex flex-col gap-1">
                  <legend className="mb-1 text-[11px] font-semibold text-stone-600 uppercase">
                    Folders
                  </legend>
                  <div className="flex max-h-36 flex-col gap-1 overflow-y-auto rounded-md border border-stone-200 bg-surface p-2">
                    {folders.map((f) => (
                      <label key={f.id} className="flex items-center gap-2 text-xs text-stone-700">
                        <input
                          type="checkbox"
                          name="allowedCollectionIds"
                          value={f.id}
                          className="accent-brand"
                        />
                        <span className="truncate" title={f.detail ?? f.label}>
                          {f.label}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {boards.length > 0 && (
                <fieldset className="flex flex-col gap-1">
                  <legend className="mb-1 text-[11px] font-semibold text-stone-600 uppercase">
                    Boards
                  </legend>
                  <div className="flex max-h-36 flex-col gap-1 overflow-y-auto rounded-md border border-stone-200 bg-surface p-2">
                    {boards.map((b) => (
                      <label key={b.id} className="flex items-center gap-2 text-xs text-stone-700">
                        <input
                          type="checkbox"
                          name="allowedSceneIds"
                          value={b.id}
                          className="accent-brand"
                        />
                        <span className="truncate" title={b.detail ?? b.label}>
                          {b.label}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          </details>
        )}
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

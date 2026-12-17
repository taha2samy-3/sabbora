"use client";
// Pick a person (or a company-directory group) to add to a local group.
import { useEffect, useState } from "react";
import { Avatar, Badge, button, cx, inputClass, selectClass } from "../ui.tsx";

type Found = {
  principalType: "user" | "group";
  principalId: string;
  name: string;
  detail: string;
  idp: boolean;
};

export function MemberPicker({
  groupId,
  action,
}: {
  groupId: string;
  action: (form: FormData) => Promise<void>;
}) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [picked, setPicked] = useState<Found | null>(null);
  useEffect(() => {
    if (!q.trim() || picked) return setFound([]);
    const t = setTimeout(async () => {
      const res = await fetch(`/api/principals?q=${encodeURIComponent(q.trim())}`);
      if (res.ok)
        setFound(
          ((await res.json()) as { results: Found[] }).results.filter(
            (f) => f.principalType === "user" || f.idp,
          ),
        );
    }, 200);
    return () => clearTimeout(t);
  }, [q, picked]);
  return (
    <form
      action={async (form) => {
        await action(form);
        setPicked(null);
        setQ("");
      }}
      className="relative flex gap-2 rounded-xl border border-stone-200 bg-surface p-3 shadow-xs"
    >
      <input type="hidden" name="groupId" value={groupId} />
      <input type="hidden" name="memberType" value={picked?.principalType ?? ""} />
      <input type="hidden" name="memberId" value={picked?.principalId ?? ""} />
      <input
        value={picked ? picked.name : q}
        onChange={(e) => {
          setPicked(null);
          setQ(e.target.value);
        }}
        placeholder="Add a person or a directory group…"
        aria-label="Add a member"
        data-testid="member-search"
        className={cx(inputClass, "min-w-0 flex-1")}
      />
      <select name="role" aria-label="Member role" className={selectClass}>
        <option value="member">Member</option>
        <option value="manager">Manager</option>
      </select>
      <button type="submit" disabled={!picked} className={button("primary")}>
        Add
      </button>
      {found.length > 0 && !picked && (
        <ul
          aria-label="Matches"
          className="absolute start-0 top-14 z-10 max-h-64 w-full overflow-y-auto rounded-xl border border-stone-200 bg-surface p-1.5 shadow-lg"
        >
          {found.map((f) => (
            <li key={`${f.principalType}:${f.principalId}`}>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-start hover:bg-stone-100"
                onClick={() => setPicked(f)}
              >
                <Avatar name={f.name} group={f.principalType === "group"} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{f.name}</span>
                  <span className="block truncate text-xs text-stone-500">{f.detail}</span>
                </span>
                {f.idp && <Badge>Directory</Badge>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}

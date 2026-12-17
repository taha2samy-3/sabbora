"use client";
// The Share dialog (spec 04 §6.3) for a board or a folder: people and groups, inherited
// access, general access, share links and "Who has access".
import { canGrant, type Role, SPACE_ROLES } from "@sabbora/shared";
import { Building2, Check, Copy, Link2, Lock, Users, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ShareEntry, ShareState, ShareTarget } from "../../lib/sharing.ts";
import { Avatar, Badge, button, cx, inputClass, selectClass, selectSmClass } from "../ui.tsx";

const ROLE_LABEL: Record<Role, string> = {
  viewer: "Can view",
  commenter: "Can comment",
  editor: "Can edit",
  owner: "Full access",
};
const GENERAL_LABEL = {
  restricted: "Only people added",
  viewer: "Everyone in the company can view",
  commenter: "Everyone in the company can comment",
  editor: "Everyone in the company can edit",
} as const;
const GENERAL_HINT = {
  restricted: "Only the people and groups above can open it.",
  viewer: "Anyone who signs in to Sabbora can find and view it.",
  commenter: "Anyone who signs in to Sabbora can view and comment.",
  editor: "Anyone who signs in to Sabbora can edit it.",
} as const;

type Found = {
  principalType: "user" | "group";
  principalId: string;
  name: string;
  detail: string;
  idp: boolean;
};
type Who = {
  people: { id: string; name: string; email: string; role: Role; via: string }[];
  everyone: Role | null;
};

async function call(target: ShareTarget, body: unknown) {
  const res = await fetch(`/api/shares/${target.kind}/${target.id}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as {
    state?: ShareState;
    link?: { url: string };
    error?: string;
  };
  if (!res.ok) throw new Error(json.error ?? `error ${res.status}`);
  return json;
}

/** A button that copies text and says so for a moment. */
function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={button("secondary", "md")}
      onClick={async () => {
        await navigator.clipboard?.writeText(text).catch(() => {});
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? (
        <Check className="h-4 w-4 text-emerald-600" aria-hidden />
      ) : (
        <Copy className="h-4 w-4" aria-hidden />
      )}
      {done ? "Copied" : label}
    </button>
  );
}

function SectionTitle({ children }: { children: string }) {
  return (
    <h3 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">{children}</h3>
  );
}

export function ShareDialog({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const [state, setState] = useState<ShareState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [picked, setPicked] = useState<Found | null>(null);
  const [newRole, setNewRole] = useState<Role>("viewer");
  const [linkRole, setLinkRole] = useState<Role>("viewer");
  const [linkDays, setLinkDays] = useState(7);
  const [newLink, setNewLink] = useState<string | null>(null);
  const [who, setWho] = useState<Who | null>(null);
  const [boardUrl, setBoardUrl] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/shares/${target.kind}/${target.id}`);
    if (!res.ok) return setError("You cannot see who this is shared with.");
    setState((await res.json()) as ShareState);
  }, [target]);

  useEffect(() => {
    dialog.current?.showModal();
    setBoardUrl(`${location.origin}/s/${target.id}`);
    void load();
  }, [load, target.id]);

  // autocomplete: people and groups together (spec 04 §6.3)
  useEffect(() => {
    if (!query.trim() || picked) return setFound([]);
    const t = setTimeout(async () => {
      const res = await fetch(`/api/principals?q=${encodeURIComponent(query.trim())}`);
      if (res.ok) setFound(((await res.json()) as { results: Found[] }).results);
    }, 200);
    return () => clearTimeout(t);
  }, [query, picked]);

  const run = async (body: unknown) => {
    setError(null);
    try {
      const out = await call(target, body);
      if (out.state) setState(out.state);
      if (out.link) setNewLink(out.link.url);
      if (who) setWho(null);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };

  const add = async () => {
    if (!picked) return;
    if (
      await run({
        action: "set",
        principalType: picked.principalType,
        principalId: picked.principalId,
        role: newRole,
      })
    ) {
      setPicked(null);
      setQuery("");
      search.current?.focus();
    }
  };

  const showWho = async () => {
    const res = await fetch(`/api/shares/${target.kind}/${target.id}?who=1`);
    if (res.ok) setWho((await res.json()) as Who);
  };

  const mine = state?.myRole;
  const grantable = SPACE_ROLES.filter((r) => canGrant(mine, r));
  const linkRoles = grantable.filter(
    (r) =>
      state &&
      r !== "owner" &&
      SPACE_ROLES.indexOf(r) <= SPACE_ROLES.indexOf(state.policy.maxLinkRole),
  );
  const direct = state?.entries.filter((e) => !e.inherited) ?? [];
  const inherited = state?.entries.filter((e) => e.inherited) ?? [];
  const isBoard = target.kind === "scene";
  const general = state?.generalAccess;

  const row = (e: ShareEntry) => {
    const editable = !e.inherited && state?.canShare && canGrant(mine, e.role);
    return (
      <li
        key={`${e.principalType}:${e.principalId}:${e.inherited?.name ?? ""}`}
        className="flex items-center gap-3 py-2"
        data-testid="share-entry"
      >
        <Avatar name={e.name} group={e.principalType === "group"} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium text-stone-900">{e.name}</span>
            {e.idp && <Badge title="From the company directory (IdP)">Directory</Badge>}
            {e.viaLink && <Badge tone="brand">via link</Badge>}
          </div>
          <div className="truncate text-xs text-stone-500">
            {e.inherited ? `Inherited from ${e.inherited.kind} “${e.inherited.name}”` : e.detail}
          </div>
        </div>
        {editable ? (
          <div className="flex items-center">
            <select
              aria-label={`Access for ${e.name}`}
              className={selectSmClass}
              value={e.role}
              onChange={(ev) =>
                void run({
                  action: "set",
                  principalType: e.principalType,
                  principalId: e.principalId,
                  role: ev.target.value,
                })
              }
            >
              {grantable.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="flex h-8 w-8 items-center justify-center rounded-md text-stone-400 hover:bg-red-50 hover:text-red-700"
              aria-label={`Remove ${e.name}`}
              title="Remove access"
              onClick={() =>
                void run({
                  action: "set",
                  principalType: e.principalType,
                  principalId: e.principalId,
                  role: null,
                })
              }
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        ) : (
          <span className="px-2 text-xs text-stone-500">{ROLE_LABEL[e.role]}</span>
        )}
      </li>
    );
  };

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onCancel={onClose}
      // the board listens for keys on the whole page (Excalidraw) and would swallow Esc
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          dialog.current?.close();
        }
      }}
      data-testid="share-dialog"
      aria-labelledby="share-title"
      className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-2xl border border-stone-200 bg-surface p-0 text-stone-900 shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex max-h-[88vh] flex-col">
        {/* header */}
        <div className="flex items-start gap-3 border-b border-stone-100 px-6 pt-5 pb-4">
          <div className="min-w-0 flex-1">
            <h2 id="share-title" className="truncate text-lg font-semibold">
              Share “{state?.title ?? "…"}”
            </h2>
            <p className="text-xs text-stone-500">
              {isBoard ? "Board" : "Folder: its boards and sub-folders get the same access"}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="-me-2 flex h-8 w-8 items-center justify-center rounded-md text-stone-500 hover:bg-stone-100 hover:text-stone-900"
            onClick={() => dialog.current?.close()}
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="flex flex-col gap-6 overflow-y-auto px-6 py-5">
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
            >
              {error}
            </p>
          )}

          {/* invite */}
          {state?.canShare && (
            <div className="relative flex gap-2">
              <input
                ref={search}
                data-testid="share-search"
                value={picked ? picked.name : query}
                onChange={(e) => {
                  setPicked(null);
                  setQuery(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && picked) void add();
                }}
                placeholder="Add people or groups by name or email"
                aria-label="Add people or groups"
                className={cx(inputClass, "min-w-0 flex-1")}
              />
              <select
                aria-label="Access for the new person or group"
                className={selectClass}
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as Role)}
              >
                {grantable.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={button("primary")}
                disabled={!picked}
                onClick={() => void add()}
              >
                Invite
              </button>
              {found.length > 0 && !picked && (
                <ul
                  aria-label="Matches"
                  className="absolute start-0 top-11 z-10 max-h-64 w-full overflow-y-auto rounded-xl border border-stone-200 bg-surface p-1.5 shadow-lg"
                >
                  {found.map((f) => (
                    <li key={`${f.principalType}:${f.principalId}`}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-start hover:bg-stone-100"
                        onClick={() => {
                          setPicked(f);
                          setFound([]);
                        }}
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
            </div>
          )}

          {/* people with access */}
          {(direct.length > 0 || inherited.length > 0) && (
            <section className="flex flex-col gap-1">
              <SectionTitle>People with access</SectionTitle>
              <ul className="divide-y divide-stone-100">
                {direct.map(row)}
                {inherited.map(row)}
              </ul>
            </section>
          )}

          {/* general access */}
          {general && (
            <section className="flex flex-col gap-2">
              <SectionTitle>General access</SectionTitle>
              <div className="flex items-center gap-3">
                <span
                  className={cx(
                    "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                    general === "restricted"
                      ? "bg-stone-100 text-stone-600"
                      : "bg-emerald-50 text-emerald-700",
                  )}
                  aria-hidden
                >
                  {general === "restricted" ? (
                    <Lock className="h-4 w-4" />
                  ) : (
                    <Building2 className="h-4 w-4" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <select
                    data-testid="general-access"
                    aria-label="General access"
                    className={cx(selectSmClass, "-ms-2 text-sm font-medium text-stone-900")}
                    disabled={!state.canShare}
                    value={general}
                    onChange={(e) => void run({ action: "general", value: e.target.value })}
                  >
                    <option value="restricted">{GENERAL_LABEL.restricted}</option>
                    {linkRoles.map((r) => (
                      <option key={r} value={r}>
                        {GENERAL_LABEL[r as keyof typeof GENERAL_LABEL]}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-stone-500">
                    {GENERAL_HINT[general as keyof typeof GENERAL_HINT]}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* share links */}
          {isBoard && state?.canShare && (
            <section className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-stone-50/60 p-4">
              <div className="flex items-start gap-3">
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-strong"
                  aria-hidden
                >
                  <Link2 className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-medium">Share link</h3>
                  <p className="text-xs text-stone-500">
                    Anyone with the link who signs in gets this access until it expires.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Link access"
                  className={selectClass}
                  value={linkRole}
                  onChange={(e) => setLinkRole(e.target.value as Role)}
                >
                  {linkRoles.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Link lasts"
                  className={selectClass}
                  value={linkDays}
                  onChange={(e) => setLinkDays(Number(e.target.value))}
                >
                  {[1, 7, 30, 90, 365]
                    .filter((d) => d <= state.policy.linkMaxDays)
                    .map((d) => (
                      <option key={d} value={d}>
                        for {d === 1 ? "1 day" : `${d} days`}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  className={button("secondary", "md", "ms-auto")}
                  onClick={() => void run({ action: "link", role: linkRole, days: linkDays })}
                >
                  Create link
                </button>
              </div>
              {newLink && (
                <div className="flex gap-2">
                  <input
                    readOnly
                    value={newLink}
                    data-testid="share-link-url"
                    aria-label="New share link"
                    className={cx(inputClass, "min-w-0 flex-1 font-mono text-xs")}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <CopyButton text={newLink} />
                </div>
              )}
              {state.links.length > 0 && (
                <ul className="divide-y divide-stone-200/70 text-sm" aria-label="Active links">
                  {state.links.map((l) => (
                    <li key={l.id} className="flex items-center gap-2 py-1.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />
                      <span className="flex-1 text-xs text-stone-600">
                        {ROLE_LABEL[l.role]} · until {new Date(l.expiresAt).toLocaleDateString()}
                      </span>
                      <button
                        type="button"
                        className={button("danger", "sm")}
                        onClick={() => void run({ action: "revoke-link", linkId: l.id })}
                      >
                        Turn off
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* who has access, expanded */}
          {isBoard && who && (
            <section data-testid="who-has-access" className="flex flex-col gap-1">
              <SectionTitle>Who has access</SectionTitle>
              <p className="text-xs text-stone-500">
                Everyone who can open this board, groups expanded.
              </p>
              <ul className="divide-y divide-stone-100">
                {who.people.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 py-1.5">
                    <Avatar name={p.name} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {p.name} <span className="text-xs text-stone-400">{p.email}</span>
                    </span>
                    <span className="text-xs text-stone-500">{ROLE_LABEL[p.role]}</span>
                  </li>
                ))}
              </ul>
              {who.everyone && (
                <p className="flex items-center gap-1.5 pt-1 text-xs text-stone-500">
                  <Building2 className="h-3.5 w-3.5" aria-hidden />
                  Plus everyone in the company: {ROLE_LABEL[who.everyone].toLowerCase()}
                </p>
              )}
            </section>
          )}
        </div>

        {/* footer */}
        <div className="flex items-center gap-2 border-t border-stone-100 bg-stone-50/60 px-6 py-3">
          {isBoard && boardUrl && <CopyButton text={boardUrl} label="Copy board link" />}
          {isBoard && !who && (
            <button type="button" className={button("ghost")} onClick={() => void showWho()}>
              <Users className="h-4 w-4" aria-hidden />
              Who has access
            </button>
          )}
          <button
            type="button"
            className={button("primary", "md", "ms-auto")}
            onClick={() => dialog.current?.close()}
          >
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** A "Share" button that opens the dialog. */
export function ShareButton({
  target,
  className,
  label = "Share",
  icon,
}: {
  target: ShareTarget;
  className?: string;
  label?: string;
  icon?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className ?? button("secondary", "sm")}
        onClick={() => setOpen(true)}
        data-testid="share-button"
      >
        {icon}
        {label}
      </button>
      {open && <ShareDialog target={target} onClose={() => setOpen(false)} />}
    </>
  );
}

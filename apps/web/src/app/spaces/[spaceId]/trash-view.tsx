"use client";
// Trash view for a space (/spaces/[spaceId]?view=trash): restore or permanently delete items.
import { Folder, LayoutDashboard, RotateCcw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { button, EmptyState } from "../../ui.tsx";

export type TrashBoard = { id: string; title: string; deleted_at: string | null };
export type TrashFolder = { id: string; name: string; deleted_at: string | null };

type Props = {
  boards: TrashBoard[];
  folders: TrashFolder[];
  canPurge: boolean;
};

const formatDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" }) : "—";

export function TrashView({ boards, folders, canPurge }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (
    kind: "board" | "folder",
    id: string,
    method: "POST" | "DELETE",
    name: string,
  ) => {
    if (
      method === "DELETE" &&
      !window.confirm(`Permanently delete "${name}"? This cannot be undone.`)
    ) {
      return;
    }
    setBusy(`${kind}:${id}`);
    setError(null);
    try {
      const res = await fetch(`/api/trash/${kind}/${id}`, { method });
      if (!res.ok) {
        const msg = ((await res.json().catch(() => ({}))) as { error?: string }).error;
        throw new Error(msg ?? `Request failed (${res.status})`);
      }
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  };

  if (boards.length === 0 && folders.length === 0) {
    return (
      <EmptyState icon={<Trash2 aria-hidden />} title="Trash is empty">
        Deleted boards and folders show up here so you can restore them anytime.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-5" data-testid="trash-view">
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </p>
      )}

      {folders.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">Folders</h2>
          <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-surface">
            {folders.map((f) => {
              const key = `folder:${f.id}`;
              return (
                <li key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <Folder className="h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div dir="auto" className="truncate font-medium text-stone-900">
                      {f.name}
                    </div>
                    <div className="text-xs text-stone-500">Deleted {formatDate(f.deleted_at)}</div>
                  </div>
                  <button
                    type="button"
                    disabled={busy === key}
                    onClick={() => void act("folder", f.id, "POST", f.name)}
                    className={button("secondary", "sm")}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                    Restore
                  </button>
                  {canPurge && (
                    <button
                      type="button"
                      disabled={busy === key}
                      onClick={() => void act("folder", f.id, "DELETE", f.name)}
                      className={button("danger", "sm")}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      Delete forever
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {boards.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">Boards</h2>
          <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-surface">
            {boards.map((b) => {
              const key = `board:${b.id}`;
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <LayoutDashboard className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div dir="auto" className="truncate font-medium text-stone-900">
                      {b.title}
                    </div>
                    <div className="text-xs text-stone-500">Deleted {formatDate(b.deleted_at)}</div>
                  </div>
                  <button
                    type="button"
                    disabled={busy === key}
                    onClick={() => void act("board", b.id, "POST", b.title)}
                    className={button("secondary", "sm")}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                    Restore
                  </button>
                  {canPurge && (
                    <button
                      type="button"
                      disabled={busy === key}
                      onClick={() => void act("board", b.id, "DELETE", b.title)}
                      className={button("danger", "sm")}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      Delete forever
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

"use client";
// Global Properties & Tag Manager view: audit tags/statuses and rename/merge tags globally.
import { Hash, Loader2, Tag } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Badge, button, cx, inputClass } from "../ui.tsx";

type TagRow = { tag: string; count: number; editableCount: number; docs: number; boards: number };
type StatusRow = { status: string; count: number };
type AliasRow = { alias: string; sceneId: string; title: string; kind: "doc" | "board" };

export function PropertiesView() {
  const [tags, setTags] = useState<TagRow[]>([]);
  const [statuses, setStatuses] = useState<StatusRow[]>([]);
  const [aliases, setAliases] = useState<AliasRow[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [targetName, setTargetName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/properties", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        tags: TagRow[];
        statuses: StatusRow[];
        aliases?: AliasRow[];
        totalItems: number;
      };
      setTags(data.tags ?? []);
      setStatuses(data.statuses ?? []);
      setAliases(data.aliases ?? []);
      setTotalItems(data.totalItems ?? 0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const renameTag = async (from: string) => {
    const to = targetName.trim().replace(/^#/, "");
    if (!to || to === from || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/properties/rename-tag", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from, to }),
      });
      if (!res.ok) {
        setMsg("Could not rename tag.");
        return;
      }
      const out = (await res.json()) as { updated: number };
      setMsg(`Updated #${from} → #${to} on ${out.updated} items.`);
      setEditing(null);
      setTargetName("");
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-stone-500">
        <Loader2 className="me-2 h-4 w-4 animate-spin" aria-hidden />
        Loading properties…
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {msg && (
        <div className="rounded-lg border border-brand/30 bg-brand-soft px-3 py-2 text-xs text-brand-strong">
          {msg}
        </div>
      )}

      <section className="space-y-3">
        <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">
          Statuses ({totalItems} accessible items)
        </h2>
        <div className="flex flex-wrap gap-2">
          {statuses.map((s) => (
            <span
              key={s.status}
              className="inline-flex items-center gap-2 rounded-lg border border-stone-200 bg-surface px-3 py-1.5 text-xs"
            >
              <span className="font-medium text-stone-800 capitalize">{s.status}</span>
              <Badge>{s.count}</Badge>
            </span>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">
          Tags ({tags.length})
        </h2>
        {tags.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-300 bg-surface/60 px-6 py-10 text-center text-sm text-stone-500">
            No tags yet. Add labels from any card’s ⋯ menu or inside a Doc’s Properties bar.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-stone-200 bg-surface">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-stone-200 bg-stone-50 text-xs font-semibold text-stone-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5 text-start">Tag</th>
                  <th className="px-4 py-2.5 text-start">Docs</th>
                  <th className="px-4 py-2.5 text-start">Boards</th>
                  <th className="px-4 py-2.5 text-start">Total</th>
                  <th className="px-4 py-2.5 text-end">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {tags.map((t) => (
                  <tr key={t.tag} className="hover:bg-stone-50/70">
                    <td className="px-4 py-2.5 font-medium">
                      <Link
                        href={`/graph`}
                        className="inline-flex items-center gap-1 text-brand hover:underline"
                      >
                        <Hash className="h-3.5 w-3.5" aria-hidden />
                        {t.tag}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-stone-600">{t.docs}</td>
                    <td className="px-4 py-2.5 text-xs text-stone-600">{t.boards}</td>
                    <td className="px-4 py-2.5 text-xs font-semibold text-stone-800">{t.count}</td>
                    <td className="px-4 py-2.5 text-end">
                      {editing === t.tag ? (
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            value={targetName}
                            onChange={(e) => setTargetName(e.target.value)}
                            placeholder="new-tag-name"
                            aria-label="New tag name"
                            className={cx(inputClass, "h-7 w-36 px-2 text-xs")}
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void renameTag(t.tag)}
                            className={button("primary", "sm", "h-7 px-2.5")}
                          >
                            Apply
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className={button("ghost", "sm", "h-7 px-2")}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={t.editableCount === 0}
                          onClick={() => {
                            setEditing(t.tag);
                            setTargetName(t.tag);
                          }}
                          className={button("secondary", "sm", "h-7 px-2.5")}
                        >
                          <Tag className="h-3 w-3" aria-hidden />
                          Rename / Merge
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">
          Aliases ({aliases.length})
        </h2>
        {aliases.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-300 bg-surface/60 px-6 py-8 text-center text-sm text-stone-500">
            No aliases yet. Add alternative names in any Doc’s Properties bar so <code>[[</code>{" "}
            link autocomplete finds it faster.
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {aliases.map((a) => (
              <Link
                key={`${a.sceneId}:${a.alias}`}
                href={a.kind === "doc" ? `/d/${a.sceneId}` : `/s/${a.sceneId}`}
                className="inline-flex items-center gap-2 rounded-lg border border-stone-200 bg-surface px-3 py-1.5 text-xs transition-colors hover:border-brand/40"
              >
                <span className="font-medium text-stone-900">{a.alias}</span>
                <span className="text-stone-400">→</span>
                <span className="truncate text-brand">{a.title}</span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

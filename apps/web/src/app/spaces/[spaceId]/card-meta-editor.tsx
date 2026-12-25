"use client";
// Inline Labels & Status editor inside every board/doc card menu (uses PATCH /api/scenes/[id]/meta).
import { Loader2, Tag } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { button, cx, inputClass, selectSmClass } from "../../ui.tsx";

const STATUS_OPTS = [
  { value: "", label: "No status" },
  { value: "draft", label: "Draft" },
  { value: "in-review", label: "In Review" },
  { value: "accepted", label: "Accepted" },
  { value: "deprecated", label: "Deprecated" },
];

const QUICK_TAGS = ["architecture", "adr", "rfc", "book", "runbook", "review"];

export function CardMetaEditor({
  sceneId,
  initialStatus,
  initialTags,
}: {
  sceneId: string;
  initialStatus: string;
  initialTags: string[];
}) {
  const router = useRouter();
  const [status, setStatus] = useState(initialStatus);
  const [tagsDraft, setTagsDraft] = useState(initialTags.join(", "));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const toggleQuickTag = (tag: string) => {
    const cur = tagsDraft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const next = cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag];
    setTagsDraft(next.join(", "));
    setSaved(false);
  };

  const save = async () => {
    setSaving(true);
    setSaved(false);
    const tags = tagsDraft
      .split(",")
      .map((s) => s.trim().replace(/^#/, ""))
      .filter(Boolean);
    try {
      const res = await fetch(`/api/scenes/${sceneId}/meta`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          properties: {
            status: status || null,
            tags: tags.length ? tags : null,
          },
          merge: true,
        }),
      });
      if (res.ok) {
        setSaved(true);
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2 p-2" data-testid="card-meta-editor">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-500">
        <Tag className="h-3.5 w-3.5" aria-hidden />
        Labels &amp; status
      </div>
      <select
        aria-label="Status"
        value={status}
        onChange={(e) => {
          setStatus(e.target.value);
          setSaved(false);
        }}
        className={cx(selectSmClass, "w-full bg-surface")}
      >
        {STATUS_OPTS.map((o) => (
          <option key={o.value || "none"} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <input
        value={tagsDraft}
        onChange={(e) => {
          setTagsDraft(e.target.value);
          setSaved(false);
        }}
        placeholder="labels: adr, auth, book"
        aria-label="Labels"
        className={cx(inputClass, "h-8 text-xs")}
      />
      <div className="flex flex-wrap gap-1">
        {QUICK_TAGS.map((t) => {
          const active = tagsDraft
            .split(",")
            .map((s) => s.trim())
            .includes(t);
          return (
            <button
              key={t}
              type="button"
              onClick={() => toggleQuickTag(t)}
              className={cx(
                "cursor-pointer rounded border px-1.5 py-0.5 text-[10px] transition-colors",
                active
                  ? "border-brand/40 bg-brand-soft text-brand-strong"
                  : "border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100",
              )}
            >
              #{t}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        disabled={saving}
        onClick={() => void save()}
        className={button("primary", "sm", "w-full")}
      >
        {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
        {saved ? "Saved" : saving ? "Saving…" : "Save labels"}
      </button>
    </div>
  );
}

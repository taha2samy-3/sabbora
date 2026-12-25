"use client";
// Inline "Save as template" button inside board card ⋯ menus (visible discoverability).
import { LayoutTemplate, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { button, cx, inputClass, menuItem } from "../../ui.tsx";

export function SaveTemplateButton({
  sceneId,
  defaultName,
}: {
  sceneId: string;
  defaultName: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(defaultName);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sceneId, name: trimmed }),
      });
      if (res.ok) {
        setDone(true);
        setOpen(false);
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  };

  if (open) {
    return (
      <form onSubmit={(e) => void submit(e)} className="flex gap-1.5 px-1.5 py-1">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Template name"
          aria-label="Template name"
          maxLength={120}
          required
          className={cx(inputClass, "h-8 text-xs")}
        />
        <button type="submit" disabled={saving} className={button("primary", "sm", "h-8 px-2.5")}>
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : "Save"}
        </button>
      </form>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        setDone(false);
        setName(defaultName);
        setOpen(true);
      }}
      className={menuItem}
    >
      <LayoutTemplate className="h-4 w-4 text-brand" aria-hidden />
      {done ? "Saved as template" : "Save as template"}
    </button>
  );
}

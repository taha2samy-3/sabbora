"use client";
import { Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { button, inputClass } from "../ui.tsx";

export function PdfUploadForm({ spaceId }: { spaceId: string }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    const fd = new FormData();
    fd.set("spaceId", spaceId);
    if (title.trim()) fd.set("title", title.trim());
    fd.set("file", file);
    const res = await fetch("/api/pdfs", { method: "POST", body: fd });
    setBusy(false);
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setError(err.error ?? "Upload failed");
      return;
    }
    const out = (await res.json()) as { url: string };
    router.push(out.url);
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-surface p-3"
    >
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Reference title (optional)"
        aria-label="PDF title"
        className={`${inputClass} min-w-52 flex-1 sm:max-w-xs`}
      />
      <input
        type="file"
        accept="application/pdf,.pdf"
        aria-label="PDF file"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        className="text-xs text-stone-600"
      />
      <button type="submit" disabled={!file || busy} className={button("primary", "sm")}>
        <Upload className="h-4 w-4" aria-hidden />
        {busy ? "Uploading…" : "Upload PDF"}
      </button>
      {error && <p className="w-full text-xs text-red-600">{error}</p>}
    </form>
  );
}

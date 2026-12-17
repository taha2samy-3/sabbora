"use client";
// Drag and drop on the dashboard: boards and folders onto a folder (into it), or onto a
// breadcrumb (up to that folder, or the space's top).
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { moveItem } from "./actions.ts";

type Item = { kind: "scene" | "collection"; id: string };
const MIME = "application/x-sabbora-item";

export function Draggable({
  item,
  children,
  className,
}: {
  item: Item;
  children: ReactNode;
  className?: string;
}) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dragging is a mouse shortcut for moving
    <div
      draggable
      data-testid={`drag-${item.kind}`}
      className={className}
      onDragStart={(e) => {
        e.dataTransfer.setData(MIME, JSON.stringify(item));
        e.dataTransfer.effectAllowed = "move";
      }}
    >
      {children}
    </div>
  );
}

/** Drop here to move into `folderId` (null: the space's top). */
export function DropTarget({
  folderId,
  children,
  className,
  label,
}: {
  folderId: string | null;
  children: ReactNode;
  className?: string;
  label: string;
}) {
  const router = useRouter();
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop zone for the mouse shortcut above
    <div
      data-drop-target={folderId ?? "top"}
      title={label}
      className={`${className ?? ""} ${over ? "ring-2 ring-brand ring-offset-2" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={async (e) => {
        setOver(false);
        const raw = e.dataTransfer.getData(MIME);
        if (!raw) return;
        e.preventDefault();
        const item = JSON.parse(raw) as Item;
        if (item.kind === "collection" && item.id === folderId) return;
        const res = await moveItem({ ...item, target: folderId });
        if (!res.ok) {
          setError(res.error);
          setTimeout(() => setError(null), 4000);
          return;
        }
        router.refresh();
      }}
    >
      {children}
      {error && (
        <span
          role="alert"
          className="absolute z-30 mt-1 rounded bg-red-50 px-2 py-1 text-xs text-red-800 shadow"
        >
          {error}
        </span>
      )}
    </div>
  );
}

"use client";
// Right-click / Shift+F10 menu on a graph node (Obsidian-style node actions).
import type { LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";

export type NodeMenuItem = {
  id: string;
  label: string;
  Icon: LucideIcon;
  run: () => void;
};

export function GraphNodeMenu({
  title,
  x,
  y,
  items,
  onClose,
}: {
  title: string;
  /** Position inside the canvas container (px). */
  x: number;
  y: number;
  items: NodeMenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const first = ref.current?.querySelector<HTMLButtonElement>("[role=menuitem]");
    first?.focus();
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [onClose]);

  const move = (dir: 1 | -1) => {
    const list = [...(ref.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    list[(i + dir + list.length) % list.length]?.focus();
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={`Actions for ${title}`}
      tabIndex={-1}
      className="absolute z-20 min-w-52 rounded-lg border border-stone-200 bg-surface p-1 shadow-xl"
      style={{ left: x, top: y }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          move(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          move(-1);
        } else if (e.key === "Tab") {
          onClose();
        }
      }}
    >
      <div
        dir="auto"
        className="truncate px-2.5 pt-1.5 pb-1 text-[11px] font-semibold text-stone-500"
      >
        {title}
      </div>
      {items.map(({ id, label, Icon, run }) => (
        <button
          key={id}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            run();
          }}
          className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-xs text-stone-700 outline-none hover:bg-stone-100 focus-visible:bg-stone-100"
        >
          <Icon className="h-3.5 w-3.5 text-stone-500" aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}

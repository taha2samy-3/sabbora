"use client";
// Header notification bell for @mentions in comments and docs (Phase 4A).
import { Bell, CheckCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { cx, iconButton } from "./ui.tsx";

type NotificationItem = {
  id: string;
  kind: "mention_comment" | "comment_reply" | "mention_doc" | "system";
  title: string;
  body: string;
  url: string;
  actorName: string | null;
  read: boolean;
  createdAt: string;
};

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        unreadCount: number;
        notifications: NotificationItem[];
      };
      setUnread(data.unreadCount);
      setItems(data.notifications);
      setLoaded(true);
    } catch {
      // ignore offline transient fetch
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 45_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  const markRead = async (id: string) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, read: true } : it)));
    setUnread((prev) => Math.max(0, prev - 1));
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    }).catch(() => undefined);
  };

  const markAllRead = async () => {
    setItems((prev) => prev.map((it) => ({ ...it, read: true })));
    setUnread(0);
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ all: true }),
    }).catch(() => undefined);
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        data-testid="notification-bell"
        aria-label={unread > 0 ? `Notifications (${unread} unread)` : "Notifications"}
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void refresh();
        }}
        className={iconButton(false, "md", "relative h-10 w-10")}
      >
        <Bell className="h-5 w-5" aria-hidden />
        {unread > 0 && (
          <span
            data-testid="notification-badge"
            className="absolute -end-0.5 -top-0.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] leading-4 font-semibold text-white"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          data-testid="notification-panel"
          className="absolute end-0 top-full z-50 mt-2 w-80 overflow-hidden rounded-xl border border-stone-200 bg-surface shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-stone-200 px-3 py-2">
            <span className="text-xs font-semibold text-stone-900">Notifications</span>
            {unread > 0 && (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-brand hover:bg-brand-soft"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden />
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {!loaded ? (
              <p className="px-3 py-6 text-center text-xs text-stone-500">Loading…</p>
            ) : items.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-stone-500">
                No notifications yet. Mention someone with <code>@name</code> to ping them.
              </p>
            ) : (
              items.map((it) => (
                <Link
                  key={it.id}
                  href={it.url}
                  onClick={() => {
                    if (!it.read) void markRead(it.id);
                    setOpen(false);
                  }}
                  className={cx(
                    "block border-b border-stone-100 px-3 py-2.5 text-xs transition-colors last:border-b-0 hover:bg-stone-50",
                    !it.read && "bg-brand-soft/40",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span dir="auto" className="truncate font-medium text-stone-900">
                      {it.actorName ? `${it.actorName}: ` : ""}
                      {it.title}
                    </span>
                    {!it.read && (
                      <span
                        className="h-2 w-2 shrink-0 rounded-full bg-brand"
                        aria-hidden
                        title="Unread"
                      />
                    )}
                  </div>
                  {it.body && (
                    <p dir="auto" className="mt-0.5 line-clamp-2 text-[11px] text-stone-600">
                      {it.body}
                    </p>
                  )}
                </Link>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

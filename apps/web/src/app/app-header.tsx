import { CircleUserRound, LogOut } from "lucide-react";
import Link from "next/link";
import { CommandSearch } from "./command-search.tsx";
import { NavLinks } from "./nav-links.tsx";
import { NotificationBell } from "./notification-bell.tsx";
import { ThemeToggle } from "./theme-toggle.tsx";
import { Avatar, Badge, Logo, menuItem, menuPanel } from "./ui.tsx";

type Props = { user: { name: string; email?: string; instanceRole: string } };

export function AppHeader({ user }: Props) {
  return (
    <header className="sticky top-0 z-40 border-b border-stone-200 bg-surface/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 xl:gap-6 xl:px-6">
        <Link href="/" className="shrink-0 rounded-md" aria-label="Sabbora home">
          <Logo className="text-xl" />
        </Link>
        <NavLinks />
        <div className="ms-auto flex items-center gap-2 xl:gap-2.5">
          <CommandSearch />
          <NotificationBell />
          <details className="relative" data-menu>
            <summary
              className="flex cursor-pointer items-center gap-2.5 rounded-full py-1 ps-1 pe-2.5 text-[15px] hover:bg-stone-100"
              aria-label="Account menu"
            >
              <Avatar name={user.name} size="lg" />
              <span className="hidden max-w-40 truncate font-medium text-stone-800 xl:inline">
                {user.name}
              </span>
            </summary>
            <div className={menuPanel}>
              <div className="flex flex-col gap-1 px-2.5 py-2">
                <span className="truncate font-medium text-stone-900">{user.name}</span>
                {user.email && (
                  <span className="truncate text-xs text-stone-500">{user.email}</span>
                )}
                {user.instanceRole === "admin" && (
                  <span>
                    <Badge tone="amber">Instance admin</Badge>
                  </span>
                )}
              </div>
              <div className="my-1 h-px bg-stone-100" />
              <ThemeToggle />
              <div className="my-1 h-px bg-stone-100" />
              <Link href="/account" className={menuItem}>
                <CircleUserRound className="h-4 w-4 text-stone-500" aria-hidden />
                Account &amp; tokens
              </Link>
              <form action="/auth/logout" method="post">
                <button type="submit" className={menuItem}>
                  <LogOut className="h-4 w-4 text-stone-500" aria-hidden />
                  Sign out
                </button>
              </form>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}

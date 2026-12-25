"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui.tsx";

const LINKS = [
  { href: "/", label: "My boards", active: (p: string) => p === "/" || p.startsWith("/spaces") },
  { href: "/shared", label: "Shared with me", active: (p: string) => p.startsWith("/shared") },
  { href: "/graph", label: "Graph", active: (p: string) => p.startsWith("/graph") },
  { href: "/pdfs", label: "PDFs", active: (p: string) => p.startsWith("/pdf") },
  { href: "/review", label: "Review", active: (p: string) => p.startsWith("/review") },
  { href: "/groups", label: "Groups", active: (p: string) => p.startsWith("/groups") },
];

/** The main navigation; the page you are on is marked. */
export function NavLinks() {
  const path = usePathname() ?? "/";
  return (
    <nav className="flex h-full items-center gap-1 text-sm" aria-label="Main">
      {LINKS.map((l) => {
        const on = l.active(path);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={on ? "page" : undefined}
            className={cx(
              "relative flex h-full items-center px-3 font-medium transition-colors",
              on ? "text-stone-900" : "text-stone-500 hover:text-stone-900",
              on &&
                "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand",
            )}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}

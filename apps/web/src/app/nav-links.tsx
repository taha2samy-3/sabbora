"use client";
import {
  CheckSquare,
  FileText,
  GraduationCap,
  LayoutGrid,
  Network,
  Share2,
  Tags,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui.tsx";

const LINKS = [
  {
    href: "/",
    label: "Boards",
    Icon: LayoutGrid,
    active: (p: string) => p === "/" || p.startsWith("/spaces"),
  },
  {
    href: "/shared",
    label: "Shared",
    Icon: Share2,
    active: (p: string) => p.startsWith("/shared"),
  },
  {
    href: "/tasks",
    label: "Tasks",
    Icon: CheckSquare,
    active: (p: string) => p.startsWith("/tasks"),
  },
  {
    href: "/properties",
    label: "Tags",
    Icon: Tags,
    active: (p: string) => p.startsWith("/properties"),
  },
  {
    href: "/graph",
    label: "Graph",
    Icon: Network,
    active: (p: string) => p.startsWith("/graph"),
  },
  {
    href: "/pdfs",
    label: "PDFs",
    Icon: FileText,
    active: (p: string) => p.startsWith("/pdf"),
  },
  {
    href: "/review",
    label: "Review",
    Icon: GraduationCap,
    active: (p: string) => p.startsWith("/review"),
  },
  {
    href: "/groups",
    label: "Groups",
    Icon: Users,
    active: (p: string) => p.startsWith("/groups"),
  },
];

/** The main navigation; the page you are on is marked. */
export function NavLinks() {
  const path = usePathname() ?? "/";
  return (
    <nav className="flex h-full items-center gap-0.5 text-sm xl:gap-1" aria-label="Main">
      {LINKS.map((l) => {
        const on = l.active(path);
        const Icon = l.Icon;
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={on ? "page" : undefined}
            className={cx(
              "relative flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap px-2 font-medium transition-colors xl:px-2.5",
              on ? "text-stone-900" : "text-stone-500 hover:text-stone-900",
              on &&
                "after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand xl:after:inset-x-2.5",
            )}
          >
            <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
            <span>{l.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

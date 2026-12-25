"use client";
// Thin brand progress bar at the top of the viewport for instant navigation feedback.
// Replaces route-level loading.tsx so Next.js keeps real HTTP 404 / 307 status codes
// instead of streaming early HTTP 200 responses for notFound() and redirect().
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export function RouteProgress() {
  const pathname = usePathname();
  const [active, setActive] = useState(false);
  const startHref = useRef<string | null>(null);
  const prevPath = useRef(pathname);

  // Stop when pathname changes.
  useEffect(() => {
    if (prevPath.current !== pathname) {
      prevPath.current = pathname;
      startHref.current = null;
      setActive(false);
    }
  }, [pathname]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const target = e.target as Element | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      let dest: URL;
      try {
        dest = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (dest.origin !== window.location.origin) return;
      if (dest.pathname.startsWith("/api/")) return;
      if (dest.href === window.location.href) return;
      // Ignore pure hash jumps on the same document.
      if (dest.pathname === window.location.pathname && dest.search === window.location.search) {
        return;
      }
      startHref.current = window.location.href;
      setActive(true);
    };

    const onPop = () => {
      startHref.current = null;
      setActive(false);
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  // Also clear on query-only App Router navigations (e.g. ?folder=..., ?view=..., ?tag=...).
  useEffect(() => {
    if (!active) return;
    const poll = window.setInterval(() => {
      if (startHref.current && window.location.href !== startHref.current) {
        startHref.current = null;
        setActive(false);
      }
    }, 80);
    const cap = window.setTimeout(() => {
      startHref.current = null;
      setActive(false);
    }, 8000);
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(cap);
    };
  }, [active]);

  if (!active) return null;

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-brand-soft"
    >
      <div className="h-full w-2/3 animate-pulse rounded-e-full bg-brand" />
    </div>
  );
}

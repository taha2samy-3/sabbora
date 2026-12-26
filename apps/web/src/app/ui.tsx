// Sabbora's small design system: one set of buttons, fields, avatars, badges and page
// furniture, so every page looks and behaves the same. Colours come from the theme
// tokens in globals.css (brand = the board's accent, neutrals = stone).
import type { ReactNode } from "react";

export const cx = (...parts: (string | false | null | undefined)[]) =>
  parts.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md";

const VARIANT: Record<Variant, string> = {
  primary: "bg-brand text-white shadow-sm hover:bg-brand-strong",
  secondary: "border border-stone-300 bg-surface text-stone-800 shadow-xs hover:bg-stone-50",
  ghost: "text-stone-700 hover:bg-stone-100",
  danger: "text-red-700 hover:bg-red-50",
};
const SIZE: Record<Size, string> = {
  sm: "h-8 gap-1.5 px-2.5 text-xs",
  md: "h-9 gap-2 px-3.5 text-sm",
};

/** Class names for a button (or a link styled as one). */
export function button(variant: Variant = "secondary", size: Size = "md", extra = "") {
  return cx(
    "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg font-medium whitespace-nowrap transition-colors",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
    "disabled:pointer-events-none disabled:opacity-50",
    VARIANT[variant],
    SIZE[size],
    extra,
  );
}

const field =
  "h-9 rounded-lg border border-stone-300 bg-surface px-3 text-sm text-stone-900 shadow-xs outline-none transition-colors placeholder:text-stone-400 hover:border-stone-400 focus:border-brand focus:ring-3 focus:ring-brand/15 disabled:bg-stone-50 disabled:text-stone-500";
export const inputClass = `w-full ${field}`;
/** Native <select> with our chevron (see .ui-select in globals.css). */
export const selectClass = `ui-select ${field} pe-8`;
export const selectSmClass =
  "ui-select h-8 rounded-md border border-transparent bg-transparent px-2 pe-7 text-xs text-stone-700 outline-none hover:bg-stone-100 focus:border-brand disabled:hover:bg-transparent";

/** Full-width primary button (sign-in and setup pages). */
export const buttonClass = button("primary", "md", "w-full h-10");

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("rounded-xl border border-stone-200 bg-surface p-6 shadow-xs", className)}>
      {children}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
      {children}
    </main>
  );
}

export function Logo({ className = "text-2xl" }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <svg viewBox="0 0 24 24" className="h-[1.1em] w-[1.1em] text-brand" aria-hidden>
        <rect x="2" y="3" width="20" height="15" rx="3" fill="currentColor" />
        <path
          d="M6 13.5c2-3 3.5-4.5 5-4.5s1.5 3 3 3 2.5-2 4-4"
          fill="none"
          stroke="white"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <path d="M8 21h8M12 18v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      Sabbora
    </span>
  );
}

export function Alert({
  tone = "error",
  children,
}: {
  tone?: "error" | "info";
  children: ReactNode;
}) {
  const cls =
    tone === "error"
      ? "border-red-200 bg-red-50 text-red-800"
      : "border-sky-200 bg-sky-50 text-sky-800";
  return (
    <div
      className={`rounded-lg border px-3 py-2 text-sm ${cls}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {children}
    </div>
  );
}

const AVATAR_COLORS = [
  "bg-rose-100 text-rose-800",
  "bg-amber-100 text-amber-800",
  "bg-emerald-100 text-emerald-800",
  "bg-sky-100 text-sky-800",
  "bg-violet-100 text-violet-800",
  "bg-teal-100 text-teal-800",
  "bg-orange-100 text-orange-800",
  "bg-indigo-100 text-indigo-800",
];
function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words.at(-1)?.[0] ?? "") : "";
  const two = last ? first + last : name.slice(0, 2);
  return two.toUpperCase();
}

/** Round initials for a person; a group gets a people glyph. Same name, same colour. */
export function Avatar({
  name,
  group = false,
  size = "md",
}: {
  name: string;
  group?: boolean;
  size?: "sm" | "md" | "lg";
}) {
  const box =
    size === "sm" ? "h-6 w-6 text-[10px]" : size === "lg" ? "h-9 w-9 text-sm" : "h-8 w-8 text-xs";
  return (
    <span
      aria-hidden
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold",
        box,
        group ? "bg-stone-200 text-stone-700" : AVATAR_COLORS[hash(name) % AVATAR_COLORS.length],
      )}
    >
      {group ? (
        <svg
          viewBox="0 0 24 24"
          className="h-[55%] w-[55%]"
          fill="none"
          stroke="currentColor"
          aria-hidden
        >
          <circle cx="9" cy="8" r="3.2" strokeWidth="2" />
          <path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5" strokeWidth="2" strokeLinecap="round" />
          <path
            d="M16 5.3a3 3 0 0 1 0 5.6M18 14.4c1.6.7 2.6 2.3 3 4.6"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      ) : (
        initials(name)
      )}
    </span>
  );
}

const BADGE = {
  neutral: "bg-stone-100 text-stone-700",
  brand: "bg-brand-soft text-brand-strong",
  amber: "bg-amber-100 text-amber-800",
  green: "bg-emerald-50 text-emerald-700",
} as const;
export function Badge({
  tone = "neutral",
  title,
  children,
}: {
  tone?: keyof typeof BADGE;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      className={cx(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium",
        BADGE[tone],
      )}
    >
      {/* a real space before the label: "eng Directory", not "engDirectory", for search and screen readers (flex hides it) */}{" "}
      {children}
    </span>
  );
}

/** The page body under the app header: one width per kind of page. */
export function Page({
  width = "wide",
  children,
  ...rest
}: {
  width?: "wide" | "narrow";
  children: ReactNode;
  "data-testid"?: string;
}) {
  return (
    <main
      {...rest}
      className={cx(
        "mx-auto flex w-full flex-col gap-6 px-6 py-8",
        width === "wide" ? "max-w-6xl" : "max-w-3xl",
      )}
    >
      {children}
    </main>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  before,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  before?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      {before}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">{title}</h1>
          {description && <p className="mt-1 text-sm text-stone-500">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-stone-300 bg-surface/60 px-6 py-14 text-center">
      <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-full bg-stone-100 text-stone-500 [&_svg]:h-5 [&_svg]:w-5">
        {icon}
      </span>
      <p className="text-sm font-medium text-stone-800">{title}</p>
      {children && <p className="max-w-sm text-sm text-stone-500">{children}</p>}
    </div>
  );
}

/** A popover panel opened by a <details>/<summary> (menus that work without JS). */
export const menuPanel =
  "absolute end-0 z-30 mt-2 flex min-w-56 flex-col rounded-xl border border-stone-200 bg-surface p-1.5 text-sm shadow-lg ring-1 ring-black/5";
export const menuItem =
  "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-sm text-stone-700 hover:bg-stone-100 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:text-stone-500";
export const menuDanger =
  "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-sm text-red-700 hover:bg-red-50 [&_svg]:h-4 [&_svg]:w-4";
/** The ⋯ trigger of a card's menu. */
export const menuTrigger =
  "flex h-8 w-8 cursor-pointer list-none items-center justify-center rounded-md text-stone-500 hover:bg-stone-100 hover:text-stone-900 [&::-webkit-details-marker]:hidden";

/** Square icon button without horizontal padding collisions (safe with h-8/h-9 w-8/w-9). */
export function iconButton(active = false, size: "sm" | "md" = "md", extra = "") {
  return cx(
    "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
    "disabled:pointer-events-none disabled:opacity-50",
    size === "sm" ? "h-8 w-8" : "h-9 w-9",
    active ? "bg-brand-soft text-brand-strong" : "text-stone-700 hover:bg-stone-100",
    extra,
  );
}

/** Instant hover/focus tooltip (replaces slow native title tooltips on icon toolbars). */
export function Tip({
  label,
  align = "center",
  children,
}: {
  label: string;
  align?: "start" | "center" | "end";
  children: ReactNode;
}) {
  const pos =
    align === "start" ? "start-0" : align === "end" ? "end-0" : "left-1/2 -translate-x-1/2";
  return (
    <span className="group/tip relative inline-flex shrink-0">
      {children}
      <span
        role="tooltip"
        className={cx(
          "pointer-events-none invisible absolute top-full z-50 mt-2 rounded-md border border-stone-800 bg-stone-900 px-2 py-1 text-xs font-medium whitespace-nowrap text-stone-50 opacity-0 shadow-lg transition-opacity duration-75",
          "group-focus-within/tip:visible group-focus-within/tip:opacity-100 group-hover/tip:visible group-hover/tip:opacity-100",
          pos,
        )}
      >
        {label}
      </span>
    </span>
  );
}

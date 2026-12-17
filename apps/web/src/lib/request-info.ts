import ipaddr from "ipaddr.js";

type HeaderBag = { get(name: string): string | null };

/** Caddy overwrites X-Forwarded-For with the real client IP (no trusted upstream proxies). */
export function clientIp(h: HeaderBag): string | null {
  const xff = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return xff || h.get("x-real-ip") || null;
}

export function ipAllowed(ip: string | null, cidrs: string[]): boolean {
  if (cidrs.length === 0) return true;
  if (!ip || !ipaddr.isValid(ip)) return false;
  const addr = ipaddr.process(ip); // unwraps IPv4-mapped IPv6
  return cidrs.some((c) => {
    try {
      const range = ipaddr.parseCIDR(c);
      return addr.kind() === range[0].kind() && addr.match(range);
    } catch {
      return false;
    }
  });
}

/** Only same-origin relative paths are allowed as post-login redirects. */
export function safeReturnTo(value: string | null | undefined, fallback = "/"): string {
  if (!value?.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  return value;
}

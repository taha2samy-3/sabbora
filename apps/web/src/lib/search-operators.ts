// Parses lightweight Obsidian-style search operators from a Cmd+K query string.
// Example: "keycloak tag:adr status:draft kind:doc" -> { text: "keycloak", tag: "adr", status: "draft", kind: "doc" }

export type ParsedSearchQuery = {
  text: string;
  tag?: string;
  status?: string;
  sceneKind?: "doc" | "board";
};

const OP_RE = /\b(tag|status|kind):([^\s]+)/gi;

export function parseSearchOperators(raw: string): ParsedSearchQuery {
  let tag: string | undefined;
  let status: string | undefined;
  let sceneKind: "doc" | "board" | undefined;

  const text = raw
    .replace(OP_RE, (_full, k: string, v: string) => {
      const key = k.toLowerCase();
      const val = v.toLowerCase().replace(/^#/, "");
      if (key === "tag" && val) tag = val;
      else if (key === "status" && val) status = val;
      else if (key === "kind" && (val === "doc" || val === "board")) sceneKind = val;
      return " ";
    })
    .replace(/\s+/g, " ")
    .trim();

  return { text, tag, status, sceneKind };
}

export function matchesPropertyFilters(
  properties: Record<string, unknown> | null | undefined,
  sceneKind: string,
  parsed: ParsedSearchQuery,
): boolean {
  if (parsed.sceneKind && sceneKind !== parsed.sceneKind) return false;
  const props = properties ?? {};
  if (parsed.status) {
    const st = typeof props.status === "string" ? props.status.toLowerCase() : "";
    if (st !== parsed.status) return false;
  }
  if (parsed.tag) {
    const tags = Array.isArray(props.tags)
      ? props.tags.map((t) => String(t).toLowerCase().replace(/^#/, ""))
      : [];
    if (!tags.some((t) => t === parsed.tag || t.startsWith(`${parsed.tag}/`))) return false;
  }
  return true;
}

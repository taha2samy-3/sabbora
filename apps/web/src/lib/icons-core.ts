// Icons and logos from an Iconify API (ADR 0041): pure ranking helpers, tested on their own.

/** icon sets drawn in their brand colors; the rest are one-color */
export const COLOR_SETS = [
  "logos",
  "devicon",
  "skill-icons",
  "vscode-icons",
  "flat-color-icons",
  "fluent-emoji-flat",
];
/** sets tried first for tech diagrams, best first */
const PREFERRED = ["logos", "devicon", "skill-icons", "simple-icons", "mdi", "tabler", "carbon"];

export type IconHit = { icon: string; set: string; name: string; color: boolean; score: number };

export const isIconName = (s: string) =>
  /^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);

/**
 * Orders Iconify search hits for a diagram: colored logo sets first, the plain mark before
 * wordmarks, an exact name before partial ones.
 */
export function rankIcons(icons: string[], query: string, style: "color" | "mono" | "any" = "any") {
  const q = query.trim().toLowerCase().replace(/\s+/g, "-");
  const hits: IconHit[] = [];
  for (const icon of icons) {
    if (!isIconName(icon)) continue;
    const [set = "", name = ""] = icon.split(":");
    const color = COLOR_SETS.includes(set);
    if (style === "color" && !color) continue;
    if (style === "mono" && color) continue;
    const pref = PREFERRED.indexOf(set);
    let score = pref >= 0 ? 100 - pref * 10 : 20;
    // in logo sets "x-icon" is the plain mark, "x" often the mark with its wordmark
    if (name === `${q}-icon`) score += 35;
    else if (name === q) score += 30;
    else if (name.startsWith(q)) score += 15;
    if (/wordmark|-text|horizontal/.test(name)) score -= 25;
    if (/-dark$|-light$/.test(name)) score -= 5;
    hits.push({ icon, set, name, color, score });
  }
  return hits.sort((a, b) => b.score - a.score || a.icon.localeCompare(b.icon));
}

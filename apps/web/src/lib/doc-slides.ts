// Pure Markdown slide splitter for Doc Slides mode (`---` divider, skipping fenced code blocks).
const FENCE_RE = /^(```|~~~)/;
const HR_RE = /^-{3,}\s*$/;

export function splitDocSlides(md: string): string[] {
  const lines = md.split(/\r?\n/);
  const slides: string[] = [];
  let buf: string[] = [];
  let inFence = false;

  for (const line of lines) {
    if (FENCE_RE.test(line.trim())) {
      inFence = !inFence;
      buf.push(line);
      continue;
    }
    if (!inFence && HR_RE.test(line.trim())) {
      const chunk = buf.join("\n").trim();
      if (chunk) slides.push(chunk);
      buf = [];
      continue;
    }
    buf.push(line);
  }
  const tail = buf.join("\n").trim();
  if (tail) slides.push(tail);
  return slides.length ? slides : [md.trim() || "# Empty document"];
}

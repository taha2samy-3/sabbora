// Slide order for presentations (plan 0001 step 3), shared by the editor and the MCP tools.
// Frames with a number (customData.sabbora.slide) come first, in that order; the rest follow in
// reading order: rows top to bottom (frames within 80px count as one row), left to right.
type FrameLike = { x?: unknown; y?: unknown; customData?: unknown };

export const slideNumber = (f: FrameLike) =>
  (f.customData as { sabbora?: { slide?: number } } | undefined)?.sabbora?.slide;

export function orderFrames<T extends FrameLike>(frames: readonly T[]): T[] {
  return [...frames].sort((a, b) => {
    const sa = slideNumber(a);
    const sb = slideNumber(b);
    if (sa !== undefined && sb !== undefined && sa !== sb) return sa - sb;
    if (sa !== undefined && sb === undefined) return -1;
    if (sa === undefined && sb !== undefined) return 1;
    const dy = Number(a.y) - Number(b.y);
    return Math.abs(dy) > 80 ? dy : Number(a.x) - Number(b.x);
  });
}

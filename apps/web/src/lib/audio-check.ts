// Voice notes (Phase 5): accept a recording only when its bytes match the type it claims
// (plan 0004 C8), so the audio route never stores something else under an audio type.

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** the audio type these bytes really are, or null */
export function sniffAudioType(b: Uint8Array): string | null {
  if (startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) return "audio/webm"; // EBML (WebM/Matroska)
  if (startsWith(b, ascii("OggS"))) return "audio/ogg";
  if (startsWith(b, ascii("RIFF")) && startsWith(b, ascii("WAVE"), 8)) return "audio/wav";
  if (startsWith(b, ascii("ftyp"), 4)) return "audio/mp4";
  if (startsWith(b, ascii("ID3")) || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0))
    return "audio/mpeg";
  return null;
}

/** do the bytes match the claimed (base) mime type? */
export const audioMatches = (claimed: string, b: Uint8Array) => sniffAudioType(b) === claimed;

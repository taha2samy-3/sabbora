import { describe, expect, it } from "vitest";
import { audioMatches, sniffAudioType } from "./audio-check.ts";

const bytes = (...parts: (number[] | string)[]) =>
  Uint8Array.from(
    parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)),
  );

describe("sniffAudioType", () => {
  it("recognizes the recorder formats", () => {
    expect(sniffAudioType(bytes([0x1a, 0x45, 0xdf, 0xa3, 0]))).toBe("audio/webm");
    expect(sniffAudioType(bytes("OggS", [0, 2]))).toBe("audio/ogg");
    expect(sniffAudioType(bytes("RIFF", [1, 2, 3, 4], "WAVEfmt "))).toBe("audio/wav");
    expect(sniffAudioType(bytes([0, 0, 0, 0x20], "ftypM4A "))).toBe("audio/mp4");
    expect(sniffAudioType(bytes("ID3", [4, 0]))).toBe("audio/mpeg");
  });
  it("refuses other content sent with an audio type", () => {
    expect(sniffAudioType(bytes("<html><script>"))).toBeNull();
    expect(audioMatches("audio/webm", bytes("<svg onload=x>"))).toBe(false);
    expect(audioMatches("audio/ogg", bytes("OggS"))).toBe(true);
  });
});

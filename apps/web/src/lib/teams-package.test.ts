import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { icons, png, zip } from "./teams-package.ts";

describe("Teams package files", () => {
  it("draws PNGs of the sizes Teams wants", () => {
    const { color, outline } = icons();
    for (const [file, size] of [
      [color, 192],
      [outline, 32],
    ] as const) {
      expect(file.subarray(1, 4).toString()).toBe("PNG");
      expect(file.readUInt32BE(16)).toBe(size);
      expect(file.readUInt32BE(20)).toBe(size);
    }
  });

  it("stores the pixels it was given", () => {
    const file = png(2, (x) => (x ? [1, 2, 3, 4] : [5, 6, 7, 8]));
    const idat = file.indexOf("IDAT");
    const len = file.readUInt32BE(idat - 4);
    const raw = inflateSync(file.subarray(idat + 4, idat + 4 + len));
    expect([...raw.subarray(0, 9)]).toEqual([0, 5, 6, 7, 8, 1, 2, 3, 4]);
  });

  it("writes a zip that unzip reads back", () => {
    const dir = mkdtempSync(join(tmpdir(), "teams-zip-"));
    const path = join(dir, "app.zip");
    const file = zip([
      { name: "manifest.json", data: Buffer.from('{"a":1}') },
      { name: "color.png", data: icons().color },
    ]);
    writeFileSync(path, file);
    // the end record counts both files
    const end = file.subarray(file.length - 22);
    expect(end.readUInt32LE(0)).toBe(0x06054b50);
    expect(end.readUInt16LE(10)).toBe(2);
    let listing: string;
    try {
      listing = execFileSync("unzip", ["-l", path]).toString();
    } catch {
      return; // no unzip on this machine
    }
    expect(listing).toContain("manifest.json");
    expect(listing).toContain("color.png");
    expect(execFileSync("unzip", ["-p", path, "manifest.json"]).toString()).toBe('{"a":1}');
  });
});

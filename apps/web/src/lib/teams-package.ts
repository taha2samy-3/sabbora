// The files of a Teams app package (ADR 0033): two PNG icons and a zip, with nothing but node:zlib.
import { crc32, deflateSync } from "node:zlib";

type Pixel = (x: number, y: number) => [number, number, number, number];

/** an RGBA PNG drawn by a function of (x, y) */
export function png(size: number, pixel: Pixel): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < size; x++) raw.set(pixel(x, y), row + 1 + x * 4);
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** a board with a pen stroke: inside a rounded box (outline: white on transparent) */
export function icons() {
  const board = (x: number, y: number, s: number) => {
    const u = x / s;
    const v = y / s;
    const frame =
      u > 0.18 &&
      u < 0.82 &&
      v > 0.24 &&
      v < 0.72 &&
      !(u > 0.24 && u < 0.76 && v > 0.3 && v < 0.66);
    const stroke = u > 0.3 && u < 0.7 && Math.abs(v - (0.56 - (u - 0.3) * 0.4)) < 0.035;
    const legs = v >= 0.72 && v < 0.84 && (Math.abs(u - 0.32) < 0.03 || Math.abs(u - 0.68) < 0.03);
    return frame || stroke || legs;
  };
  const color = png(192, (x, y) =>
    board(x, y, 192) ? [255, 255, 255, 255] : [0x69, 0x65, 0xdb, 255],
  );
  const outline = png(32, (x, y) => (board(x, y, 32) ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  return { color, outline };
}

/** a zip of stored (uncompressed) files: what Teams accepts, small enough not to need deflate */
export function zip(files: { name: string; data: Buffer }[]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const crc = crc32(f.data) >>> 0;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4); // version needed
    h.writeUInt16LE(0x0800, 6); // utf-8 names
    h.writeUInt16LE(0, 8); // stored
    h.writeUInt32LE(0x00210000, 10); // 1980-01-01 00:00
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(f.data.length, 18);
    h.writeUInt32LE(f.data.length, 22);
    h.writeUInt16LE(name.length, 26);
    local.push(h, name, f.data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(0, 10);
    c.writeUInt32LE(0x00210000, 12);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(f.data.length, 20);
    c.writeUInt32LE(f.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + f.data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}

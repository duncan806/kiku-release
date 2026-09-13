#!/usr/bin/env node
/**
 * Render the placeholder tray mascot to a PNG and print it as base64, for
 * pasting into apps/desktop/electron/main/trayIcon.ts.
 *
 * A hand-rolled encoder rather than a dependency: it is 60 lines, runs once
 * when the placeholder changes, and will be deleted the day real artwork
 * arrives.
 */
import { deflateSync } from 'node:zlib';

const SIZE = 32;

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

// RGBA, straight alpha (PNG is never premultiplied).
const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
const cx = SIZE / 2;
const cy = SIZE / 2 + 1;
const radius = SIZE / 2 - 2;

for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (SIZE * 4 + 1);
  raw[rowStart] = 0; // filter: none
  for (let x = 0; x < SIZE; x++) {
    const o = rowStart + 1 + x * 4;
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    const coverage = Math.min(1, Math.max(0, radius - d + 0.5));
    if (coverage <= 0) continue;

    const eye =
      Math.hypot(x + 0.5 - (cx - 5), y + 0.5 - (cy - 2)) < 2.4 ||
      Math.hypot(x + 0.5 - (cx + 5), y + 0.5 - (cy - 2)) < 2.4;
    const [r, g, b] = eye ? [0x33, 0x30, 0x2c] : [0xff, 0xc9, 0x7a];

    raw[o] = r;
    raw[o + 1] = g;
    raw[o + 2] = b;
    raw[o + 3] = Math.round(255 * coverage);
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // colour type: RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

console.log(`bytes=${png.length}`);
console.log(png.toString('base64'));

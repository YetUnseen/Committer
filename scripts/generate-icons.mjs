import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve(process.cwd(), 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function drawIconPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      // Default #09090b background
      let r = 9;
      let g = 9;
      let b = 11;
      const a = 255;

      // Subtle border frame
      const margin = Math.max(2, Math.floor(size * 0.04));
      if (
        (x === margin || x === size - margin - 1 || y === margin || y === size - margin - 1) &&
        x >= margin &&
        x < size - margin &&
        y >= margin &&
        y < size - margin
      ) {
        r = 39;
        g = 39;
        b = 42;
      }

      // Center commit node (#3b82f6)
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= size * 0.095) {
        r = 59;
        g = 130;
        b = 246;
      }

      // Left chevron '<' in #3b82f6
      const ny = (y - cy) / (size * 0.2);
      if (Math.abs(ny) <= 1) {
        const lx = cx - size * 0.26 + Math.abs(ny) * (size * 0.14);
        if (Math.abs(x - lx) <= Math.max(2, size * 0.03)) {
          r = 59;
          g = 130;
          b = 246;
        }
        // Right chevron '>' in #f4f4f5
        const rx = cx + size * 0.26 - Math.abs(ny) * (size * 0.14);
        if (Math.abs(x - rx) <= Math.max(2, size * 0.03)) {
          r = 244;
          g = 244;
          b = 245;
        }
      }

      // Outer rounded corner softness
      if (dist > size * 0.72 && radius > 0) {
        r = 9;
        g = 9;
        b = 11;
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.writeFileSync(path.join(outDir, 'icon-192.png'), drawIconPng(192));
fs.writeFileSync(path.join(outDir, 'icon-512.png'), drawIconPng(512));
fs.writeFileSync(path.join(outDir, 'apple-touch-icon.png'), drawIconPng(180));
console.log('Generated PWA icons in public/icons/');

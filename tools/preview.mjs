// Renders the characters to PNG for a visual check (to finalize the art without flashing the board)
//   Run: node tools/preview.mjs
import zlib from 'node:zlib';
import fs from 'node:fs';
import { newBuf, renderFace, getPx } from '../web/render.js';
import { CHARACTERS } from '../web/characters.js';

const SC = 4, GAP = 6;

function writePNG(file, w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  }
  const idat = zlib.deflateSync(raw);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
    let c = 0xFFFFFFFF; for (const b of body) c = crcT[(c ^ b) & 0xFF] ^ (c >>> 8);
    const crc = Buffer.alloc(4); crc.writeUInt32BE((c ^ 0xFFFFFFFF) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0)),
  ]));
}

const P = (o = {}) => Object.assign(
  { eyeL: 0, eyeR: 0, open: 0, smile: 0, brow: 0, wide: 0, pucker: 0, hx: 0, hy: 0, hr: 0, expr: 0 }, o);

const POSES = [
  ['neutral', P()],
  ['smile', P({ smile: 75, open: 10 })],
  ['surprised', P({ open: 70, brow: 80, wide: 80 })],
  ['wink', P({ eyeL: 100, eyeR: 0, smile: 50 })],
  ['frown', P({ brow: -90, smile: -40, eyeL: 30, eyeR: 30 })],
  ['kiss', P({ pucker: 85 })],
  ['sad', P({ smile: -70, brow: 55, eyeL: 25, eyeR: 25 })],
  ['tongue', P({ open: 60, eyeL: 95, eyeR: 95, smile: 40, expr: 8 })],
  ['sleep', P({ eyeL: 100, eyeR: 100, open: 15 })],
  ['head', P({ smile: 40, hx: 40, hy: -25, hr: 25 })],
];

const cols = POSES.length, rows = CHARACTERS.length;
const cw = 128 * SC + GAP, chh = 64 * SC + GAP;
const W = cols * cw + GAP, H = rows * chh + GAP;
const rgb = Buffer.alloc(W * H * 3, 24);
const buf = newBuf();

for (let r = 0; r < rows; r++) {
  for (let c = 0; c < cols; c++) {
    renderFace(buf, CHARACTERS[r], POSES[c][1]);
    const ox = GAP + c * cw, oy = GAP + r * chh;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {
      const on = getPx(buf, x, y);
      for (let sy = 0; sy < SC; sy++) for (let sx = 0; sx < SC; sx++) {
        const i = ((oy + y * SC + sy) * W + (ox + x * SC + sx)) * 3;
        rgb[i] = on ? 120 : 0; rgb[i + 1] = on ? 240 : 0; rgb[i + 2] = on ? 255 : 8;
      }
    }
  }
}
writePNG(new URL('../preview_out/all.png', import.meta.url).pathname, W, H, rgb);
console.log('Saved: preview_out/all.png  (columns=' + POSES.map(p => p[0]).join(' / ') + ')');

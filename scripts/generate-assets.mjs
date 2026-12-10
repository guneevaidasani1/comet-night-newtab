// Generates every image the extensions use, procedurally (no downloads):
//   theme/images/theme_frame.png, theme/images/theme_frame_inactive.png
//   newtab/icons/icon{16,48,128}.png, theme/icons/icon128.png
// Usage: node scripts/generate-assets.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---------- tiny PNG encoder ----------
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePNG(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function save(rel, w, h, rgba) {
  const out = join(ROOT, rel);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encodePNG(w, h, rgba));
  console.log('wrote', rel, `${w}x${h}`);
}

// ---------- helpers ----------
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const P = {
  navy: hex('#0B1030'), indigo: hex('#1C1F5E'), violet: hex('#5B3FA8'),
  cyan: hex('#5FE3F0'), teal: hex('#3FC9B0'), pink: hex('#F28AD0'),
  magenta: hex('#C9579E'), lav: hex('#E6E0FF'),
};
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function rng(seed) { // mulberry32
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
class Img {
  constructor(w, h) { this.w = w; this.h = h; this.d = new Float32Array(w * h * 4); }
  set(x, y, c, a = 1) { if (x < 0 || y < 0 || x >= this.w || y >= this.h) return; const i = (y * this.w + x) * 4; this.d.set([c[0], c[1], c[2], a * 255], i); }
  blend(x, y, c, a) { // alpha-over onto an opaque pixel
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const i = (y * this.w + x) * 4;
    for (let k = 0; k < 3; k++) this.d[i + k] += (c[k] - this.d[i + k]) * Math.min(1, a);
  }
  fill(c) { for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) this.set(x, y, c); }
  // nearest-neighbour upscale, for chunky pixels
  scaled(s) {
    const o = new Img(this.w * s, this.h * s);
    for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) {
      const i = (((y / s) | 0) * this.w + ((x / s) | 0)) * 4, j = (y * o.w + x) * 4;
      for (let k = 0; k < 4; k++) o.d[j + k] = this.d[i + k];
    }
    return o;
  }
  buf() { return Buffer.from(Uint8ClampedArray.from(this.d).buffer); }
}
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.5);

// ---------- theme frame ----------
// Drawn at half resolution then doubled, so it matches the chunky new tab.
function themeFrame(dim) {
  const W = 800, H = 60; // -> 1600 x 120
  const im = new Img(W, H);
  const r = rng(7);
  // same colours as the top of the new tab's sky, so the tab strip runs straight into the page
  const SKY_TOP = [4, 8, 34], SKY_DEEP = [10, 20, 82];
  const base = mix(SKY_TOP, [0, 0, 0], dim);
  im.fill(base);
  // very faint vertical gradient toward deeper blue at the bottom (dithered)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const t = (y / H) * 0.22 + BAYER[(y & 3) * 4 + (x & 3)] * 0.06;
    im.blend(x, y, mix(SKY_DEEP, [0, 0, 0], dim), Math.max(0, t));
  }
  // starfield
  for (let i = 0; i < 260; i++) {
    const x = (r() * W) | 0, y = (r() * H) | 0;
    const tint = [P.lav, P.cyan, P.pink, P.lav][(r() * 4) | 0];
    im.blend(x, y, tint, (0.18 + r() * 0.32) * (1 - dim * 0.6));
  }
  for (let i = 0; i < 10; i++) { // a few brighter "plus" stars
    const x = 2 + ((r() * (W - 4)) | 0), y = 2 + ((r() * (H - 4)) | 0), a = 0.5 * (1 - dim * 0.6);
    im.blend(x, y, P.lav, a);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) im.blend(x + dx, y + dy, P.cyan, a * 0.35);
  }
  // soft comet streak: from upper-right (head) down to lower-left, cyan -> pink -> violet
  const hx = W * 0.82, hy = 10, len = W * 0.62, ang = Math.atan2(26, -len);
  const dx = Math.cos(ang), dy = Math.sin(ang);
  const strength = 0.32 * (1 - dim * 0.5);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const px = x - hx, py = y - hy;
    const along = px * dx + py * dy; // distance behind the head
    if (along < -4 || along > len) continue;
    const across = Math.abs(-px * dy + py * dx);
    const t = Math.max(0, along) / len;
    const width = 1.2 + t * 7;
    let a = Math.max(0, 1 - across / width) * Math.pow(1 - t, 1.4) * strength;
    if (along < 0) a *= Math.max(0, 1 + along / 4);
    a += BAYER[(y & 3) * 4 + (x & 3)] * 0.05; // ordered dither = pixel-art banding
    if (a <= 0.02) continue;
    const c = t < 0.35 ? mix(P.cyan, P.teal, t / 0.35) : t < 0.7 ? mix(P.teal, P.pink, (t - 0.35) / 0.35) : mix(P.pink, P.violet, (t - 0.7) / 0.3);
    im.blend(x, y, c, Math.round(a * 8) / 8); // quantise alpha for crisp steps
  }
  // comet head + tiny bloom
  for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
    const d = Math.hypot(x, y);
    im.blend(Math.round(hx) + x, hy + y, P.cyan, Math.max(0, 0.35 - d * 0.08) * (1 - dim * 0.5));
  }
  im.blend(Math.round(hx), hy, P.lav, 0.8 * (1 - dim * 0.5));
  return im.scaled(2);
}

// ---------- icon: a pixel comet on a navy rounded square ----------
function icon() {
  const S = 16;
  const im = new Img(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const corner = (x === 0 || x === S - 1) && (y === 0 || y === S - 1);
    if (!corner) im.set(x, y, mix(P.navy, P.indigo, y / S));
  }
  const stars = [[3, 3], [12, 12], [2, 10], [9, 2], [13, 7]];
  for (const [x, y] of stars) im.blend(x, y, P.lav, 0.6);
  // tail from head (11,4) down-left
  const tail = [[10, 5, P.cyan], [9, 6, P.cyan], [8, 7, P.teal], [7, 8, P.teal], [6, 9, P.pink], [5, 10, P.pink], [4, 11, P.violet], [3, 12, P.violet]];
  tail.forEach(([x, y, c], i) => { im.blend(x, y, c, 1 - i * 0.08); im.blend(x + 1, y + 1, c, 0.45 - i * 0.04); im.blend(x - 1, y, c, 0.3 - i * 0.03); });
  for (const [x, y] of [[11, 3], [12, 4], [11, 5], [10, 4]]) im.blend(x, y, P.cyan, 0.7);
  im.set(11, 4, P.lav);
  return im;
}

save('theme/images/theme_frame.png', 1600, 120, themeFrame(0).buf());
save('theme/images/theme_frame_inactive.png', 1600, 120, themeFrame(0.35).buf());
const ic = icon();
for (const [s, rel] of [[1, 'newtab/icons/icon16.png'], [3, 'newtab/icons/icon48.png'], [8, 'newtab/icons/icon128.png'], [8, 'theme/icons/icon128.png']]) {
  const im = ic.scaled(s);
  save(rel, im.w, im.h, im.buf());
}

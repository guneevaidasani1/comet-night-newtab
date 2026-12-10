// Comet Night: a procedural anime-style night sky rendered to a canvas and gently upscaled.
// Everything here is generated in code; there are no image files.
'use strict';

(() => {
  const canvas = document.getElementById('sky');
  const ctx = canvas.getContext('2d', { alpha: false });

  // Internal resolution follows the screen (~2.5 screen px per scene px), so it stays crisp
  // on 1080p and 4K alike. S scales every size that was designed for a 180px-tall scene.
  let W = 640, H = 360, S = 2;

  const params = new URLSearchParams(location.search);
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = motionQuery.matches;

  const COMET_PERIOD = 48; // seconds for one full pass (loops seamlessly)

  // ---------- palette & helpers ----------
  const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const C = {
    navy: hex('#0B1030'), indigo: hex('#1C1F5E'), violet: hex('#5B3FA8'),
    cyan: hex('#5FE3F0'), teal: hex('#3FC9B0'), pink: hex('#F28AD0'),
    magenta: hex('#C9579E'), lav: hex('#E6E0FF'),
  };
  const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.5);

  function gradient(stops, t) {
    t = clamp(t, 0, 1);
    for (let i = 1; i < stops.length; i++) {
      if (t <= stops[i][0]) {
        const [t0, c0] = stops[i - 1], [t1, c1] = stops[i];
        return mix(c0, c1, (t - t0) / (t1 - t0 || 1));
      }
    }
    return stops[stops.length - 1][1];
  }

  function rng(seed) { // mulberry32: deterministic, so a resize redraws the same world
    return () => {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // smooth value noise + fractal sum, for haze, clouds and ridgelines
  function hash2(x, y, seed) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function vnoise(x, y, seed) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed), c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, seed, oct = 4) {
    let s = 0, a = 0.5, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += a * vnoise(x * f, y * f, seed + i * 31); n += a; a *= 0.5; f *= 2; }
    return s / n;
  }

  const makeCanvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, w); c.height = Math.max(1, h);
    return c;
  };
  function glowSprite(size, stops) {
    const c = makeCanvas(size, size), g = c.getContext('2d');
    const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [o, col] of stops) grd.addColorStop(o, col);
    g.fillStyle = grd; g.fillRect(0, 0, size, size);
    return c;
  }

  // ---------- world state (rebuilt on resize) ----------
  let skyLayer, groundLayer, tailCanvas, tailCtx, tailImg, TW, TH;
  let stars = [], clouds = [], blades = [];
  let hillTop, horizonY;
  let bloom, starGlow, coreGlow;

  const SKY_STOPS = [
    [0, hex('#070A22')], [0.26, C.navy], [0.46, hex('#1C2A78')], [0.62, hex('#3446B0')], [0.74, C.violet],
    [0.85, C.magenta], [0.95, C.pink], [1, hex('#F7A8DC')],
  ];

  // The Milky Way: a soft diagonal band of haze and dense faint stars.
  function bandAt(x, y) {
    const bx = x / W, by = y / H;
    const d = by - (0.02 + 0.5 * bx);
    const n = fbm(x / (55 * S), y / (55 * S), 7, 3);
    return Math.exp(-((d / 0.15) ** 2)) * (0.45 + 0.75 * n) * smooth(horizonY, horizonY - 70 * S, y);
  }

  function buildSky() {
    skyLayer = makeCanvas(W, H);
    const g = skyLayer.getContext('2d');
    const img = g.createImageData(W, H);
    const D = img.data;
    // the noisy haze is computed on a coarse grid (it is soft anyway): ~16x less work
    const Q = 6, hw = Math.ceil(W / Q) + 2, hh = Math.ceil(H / Q) + 2;
    const haze = new Float32Array(hw * hh * 3);
    for (let gy = 0; gy < hh; gy++) for (let gx = 0; gx < hw; gx++) {
      const x = gx * Q, y = gy * Q;
      const band = bandAt(x, y);
      const j = (gy * hw + gx) * 3;
      if (band < 0.01) continue;
      const dust = 1 - 0.55 * smooth(0.55, 0.75, fbm(x / (18 * S), y / (18 * S), 3, 3)) * Math.min(1, band * 1.4);
      const h = band * dust * 30;
      const hc = mix(hex('#4A5BD0'), C.pink, fbm(x / (90 * S), y / (90 * S), 11, 2));
      haze[j] = (hc[0] / 255) * h; haze[j + 1] = (hc[1] / 255) * h * 0.85; haze[j + 2] = (hc[2] / 255) * h;
    }
    for (let y = 0; y < H; y++) {
      const base = gradient(SKY_STOPS, y / (horizonY + 6 * S));
      const fy = y / Q, y0 = fy | 0, ty = fy - y0;
      for (let x = 0; x < W; x++) {
        // broad warm glow low on the right, behind the hill
        const gx = (x - W * 0.62) / (W * 0.7), gy = (y - horizonY) / (H * 0.55);
        const glow = Math.max(0, 1 - gx * gx - gy * gy) * 16;
        const fx = x / Q, x0 = fx | 0, tx = fx - x0;
        const a = (y0 * hw + x0) * 3, b = a + 3, c = a + hw * 3, e = c + 3;
        const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
        const d = BAYER[(y & 3) * 4 + (x & 3)] * 1.6; // tiny dither, just enough to stop banding
        const i = (y * W + x) * 4;
        D[i] = base[0] + glow + haze[a] * w00 + haze[b] * w10 + haze[c] * w01 + haze[e] * w11 + d;
        D[i + 1] = base[1] + glow * 0.4 + haze[a + 1] * w00 + haze[b + 1] * w10 + haze[c + 1] * w01 + haze[e + 1] * w11 + d;
        D[i + 2] = base[2] + glow * 0.8 + haze[a + 2] * w00 + haze[b + 2] * w10 + haze[c + 2] * w01 + haze[e + 2] * w11 + d;
        D[i + 3] = 255;
      }
    }
    // thousands of static faint stars, denser inside the Milky Way
    const r = rng(77);
    const n = Math.round((W * H) / 40);
    for (let k = 0; k < n; k++) {
      const x = (r() * W) | 0, y = (r() * horizonY) | 0;
      const band = bandAt(x, y);
      if (r() > 0.18 + band * 1.2) continue;
      const fade = smooth(horizonY, horizonY - 60 * S, y);
      const a = (0.12 + r() * 0.45) * fade;
      const tint = r() < 0.15 ? C.cyan : r() < 0.15 ? C.pink : C.lav;
      const i = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) D[i + c] += (tint[c] - D[i + c]) * a;
    }
    g.putImageData(img, 0, 0);
  }

  function buildStars() {
    const r = rng(1234);
    const count = Math.round((W * H) / 380);
    const tints = [C.lav, C.lav, C.lav, C.cyan, C.pink, mix(C.lav, C.cyan, 0.5)];
    stars = [];
    for (let i = 0; i < count; i++) {
      const y = Math.floor(Math.pow(r(), 1.3) * horizonY * 0.95);
      const fade = clamp((horizonY - y) / (H * 0.35), 0.12, 1);
      const bright = r() < 0.035;
      stars.push({
        x: Math.floor(r() * W), y,
        base: (bright ? 0.9 : 0.3 + r() * 0.55) * fade,
        speed: 0.5 + r() * 2.4, phase: r() * Math.PI * 2,
        tint: bright ? 0 : (r() * tints.length) | 0, bright,
        size: bright ? (5 + r() * 4) * S : 0,
      });
    }
    stars.sort((a, b) => a.tint - b.tint);
    stars.tintStyles = tints.map((c) => css(c));
  }

  // A soft, volumetric cloud: a density field (domes + fractal noise) lit from above.
  function cloudSprite(w, h, pal, seed) {
    const r = rng(seed * 7919);
    const Z = 2; // density field resolution divisor (drawn back up with smoothing)
    // big domes along a common base, each crowned with smaller puffs: a cauliflower cumulus
    const blobs = [];
    const n = 3 + Math.floor(w / (22 * S));
    const maxR = (h - 3 * S) / 1.7;
    const domes = [];
    for (let i = 0; i < n; i++) {
      const cx = w * 0.16 + ((i + 0.5) / n) * w * 0.68 + (r() - 0.5) * 6 * S;
      const env = Math.pow(Math.sin((Math.PI * cx) / w), 0.7);
      const rad = maxR * (0.35 + 0.65 * env) * (0.6 + r() * 0.4);
      domes.push([cx, h - 2 * S - rad * 0.55, rad]);
    }
    domes.push([w * (0.38 + r() * 0.24), h - 2 * S - maxR * 0.62, maxR]);
    for (const [cx, cy, rad] of domes) {
      blobs.push([cx, cy, rad]);
      const puffs = 3 + Math.floor(r() * 3);
      for (let j = 0; j < puffs; j++) {
        const ang = -Math.PI * (0.12 + 0.76 * ((j + r() * 0.8) / puffs));
        const pr = rad * (0.32 + r() * 0.2);
        blobs.push([cx + Math.cos(ang) * rad * 0.72, cy + Math.sin(ang) * rad * 0.62, pr]);
      }
    }
    // grow the sprite so no puff is clipped flat at its edges
    const pad = 2 * S;
    let minX = Infinity, maxX = -Infinity, minY = Infinity;
    for (const [cx, cy, rad] of blobs) { minX = Math.min(minX, cx - rad); maxX = Math.max(maxX, cx + rad); minY = Math.min(minY, cy - rad); }
    const ox = pad - minX, oy = Math.max(0, pad - minY);
    for (const b of blobs) { b[0] += ox; b[1] += oy; }
    w = Math.ceil(maxX - minX + 2 * pad); h = Math.ceil(h + oy);
    // painter's order: higher puffs first, so lower domes overlap them like real cumulus
    blobs.sort((a, b) => a[1] - b[1]);
    const nb = blobs.length, B = new Float32Array(blobs.flat()), Binv = new Float32Array(blobs.map((b) => 1 / (b[2] * b[2])));
    const cw = Math.ceil(w / Z), ch = Math.ceil(h / Z);
    const base = makeCanvas(cw, ch), lit = makeCanvas(cw, ch);
    const bg = base.getContext('2d'), lg = lit.getContext('2d');
    const bi = bg.createImageData(cw, ch), li = lg.createImageData(cw, ch);
    const deep = mix(pal.body, C.navy, 0.45);
    const Lx = -0.25, Ly = -0.75, Lz = 0.61; // light from above (and a little from the left)
    for (let Y = 0; Y < ch; Y++) for (let X = 0; X < cw; X++) {
      const x = X * Z + Z / 2, y = Y * Z + Z / 2;
      const wob = 1 + (vnoise(x / (4 * S), y / (4 * S), seed) - 0.5) * 0.28; // ragged, billowy edges
      let front = -1, fq = 1, cover = 0;
      for (let k = 0; k < nb; k++) {
        const bx = x - B[k * 3], by = y - B[k * 3 + 1];
        const q = (bx * bx + by * by) * Binv[k] * wob;
        if (q < 1) { front = k; fq = q; }
        const e = 1 - smooth(0.82, 1, q);
        if (e > cover) cover = e;
      }
      const flat = smooth(h - 1, h - 3 * S, y); // flat cloud base
      const a = cover * flat;
      if (front < 0 || a <= 0.01) continue;
      // sphere shading of the front-most puff
      const r0 = 1 / Math.sqrt(Binv[front]);
      const nx = (x - B[front * 3]) / r0, ny = (y - B[front * 3 + 1]) / r0;
      const nz = Math.sqrt(Math.max(0, 1 - fq));
      const lam = nx * Lx + ny * Ly + nz * Lz;
      const v = y / h;
      let c = mix(deep, pal.body, smooth(-0.35, 0.35, lam));
      c = mix(c, pal.hi, smooth(0.35, 0.95, lam));
      c = mix(c, pal.lo, Math.min(0.85, smooth(0.2, 1, ny) * 0.55 + smooth(0.55, 1, v) * 0.55)); // pink from the horizon
      const tex = 0.96 + vnoise(x / (1.4 * S), y / (1.4 * S), seed + 5) * 0.08;
      const i = (Y * cw + X) * 4;
      bi.data[i] = c[0] * tex; bi.data[i + 1] = c[1] * tex; bi.data[i + 2] = c[2] * tex;
      bi.data[i + 3] = a * pal.alpha * 255;
      const light = smooth(0.2, 0.9, lam);
      const lc = mix(C.pink, C.cyan, light);
      li.data[i] = lc[0]; li.data[i + 1] = lc[1]; li.data[i + 2] = lc[2];
      li.data[i + 3] = a * (0.15 + light * 0.85) * 255;
    }
    bg.putImageData(bi, 0, 0);
    lg.putImageData(li, 0, 0);
    return { base, lit, w, h, oy };
  }

  function buildClouds() {
    const r = rng(99);
    // three overlapping banks: far (hazy), a big billowing middle, and a pink-lit front row
    const layers = [
      { n: 3, w: [110, 170], h: [26, 38], y: [0.6, 0.69], speed: 0.4, pal: { hi: hex('#A9AEF2'), body: hex('#5560B8'), lo: hex('#A4579E'), alpha: 0.88 } },
      { n: 3, w: [100, 160], h: [40, 60], y: [0.4, 0.52], speed: 0.8, pal: { hi: hex('#F4F6FF'), body: hex('#6F7FD8'), lo: hex('#D46AB4'), alpha: 0.97 } },
      { n: 2, w: [90, 140], h: [32, 46], y: [0.53, 0.63], speed: 1.3, pal: { hi: hex('#FFEAF8'), body: hex('#9184DC'), lo: hex('#E880C4'), alpha: 0.97 } },
    ];
    clouds = [];
    const queue = [];
    const across = Math.max(1, W / H / (16 / 9));
    layers.forEach((L, li) => {
      const count = Math.round(L.n * across);
      for (let i = 0; i < count; i++) {
        const w = Math.round((L.w[0] + r() * (L.w[1] - L.w[0])) * S);
        const h = Math.round((L.h[0] + r() * (L.h[1] - L.h[0])) * S);
        queue.push({
          w, h, pal: L.pal, seed: 100 + li * 10 + i, layer: li, speed: L.speed * S * (0.8 + r() * 0.4),
          x0: ((i + r() * 0.6) / count) * (W + w), y: Math.round(H * (L.y[0] + r() * (L.y[1] - L.y[0]))),
        });
      }
    });
    // Build one cloud per task so the first frame appears immediately; each fades in when ready.
    const gen = ++cloudGen;
    const pump = () => {
      if (gen !== cloudGen || !queue.length) return;
      const q = queue.shift();
      const sp = cloudSprite(q.w, q.h, q.pal, q.seed);
      clouds.push({ ...q, ...sp, y: q.y - sp.oy, born: performance.now() });
      setTimeout(pump, 0);
    };
    setTimeout(pump, 0);
  }
  let cloudGen = 0;

  // The person on the hill: sitting with knees up, facing left toward the comet, head tilted back.
  // The bitmap is upscaled with bilinear sampling + threshold, which rounds off the stair-steps.
  const PERSON = [
    '......###....',
    '.....#####...',
    '.....#####...',
    '......####...',
    '.......##....',
    '.......####..',
    '......######.',
    '..##########.',
    '.###########.',
    '.##.########.',
    '.##..#######.',
    '.##...######.',
    '#############',
  ];
  function smoothBitmap(rows, k) {
    const sw = rows[0].length, sh = rows.length;
    const at = (x, y) => (x < 0 || y < 0 || x >= sw || y >= sh ? 0 : rows[y][x] === '#' ? 1 : 0);
    const w = Math.round(sw * k), h = Math.round(sh * k), out = [];
    for (let Y = 0; Y < h; Y++) {
      let row = '';
      for (let X = 0; X < w; X++) {
        const sx = (X + 0.5) / k - 0.5, sy = (Y + 0.5) / k - 0.5;
        const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
        const v = at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) +
          at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy;
        row += v >= 0.5 ? '#' : '.';
      }
      out.push(row);
    }
    return out;
  }

  function buildGround() {
    groundLayer = makeCanvas(W, H);
    const g = groundLayer.getContext('2d');
    const r = rng(42);

    // far ridge across the horizon, lit by the pink haze
    const farGrad = g.createLinearGradient(0, horizonY - 10 * S, 0, H);
    farGrad.addColorStop(0, css(hex('#4A3388'))); farGrad.addColorStop(0.15, css(hex('#2E2066'))); farGrad.addColorStop(1, css(hex('#1A1446')));
    const ridge = (fn, style) => {
      g.fillStyle = style;
      g.beginPath(); g.moveTo(0, H);
      for (let x = 0; x <= W; x += 2) g.lineTo(x, fn(x));
      g.lineTo(W, H); g.closePath(); g.fill();
    };
    ridge((x) => horizonY + (fbm(x / (45 * S), 0.5, 21) - 0.5) * 22 * S + Math.sin(x / (30 * S)) * 2 * S, farGrad);
    // nearer rolling band
    const midGrad = g.createLinearGradient(0, H * 0.9, 0, H);
    midGrad.addColorStop(0, css(hex('#191345'))); midGrad.addColorStop(1, css(hex('#0E0B2E')));
    ridge((x) => H * 0.93 + (fbm(x / (35 * S), 3.5, 33) - 0.5) * 12 * S, midGrad);

    // front hill, bottom-right
    const hillCol = hex('#070920'), rimCol = hex('#3A2F86');
    const peakX = W * 0.8;
    const hillY = (x) => {
      const k = (x - peakX) / Math.max(90 * S, W * 0.3);
      return H * 0.7 + k * k * H * 0.22 + (fbm(x / (14 * S), 9.5, 44) - 0.5) * 5 * S;
    };
    hillTop = new Int16Array(W).fill(H);
    for (let x = 0; x < W; x++) { const y = Math.round(hillY(x + 0.5)); if (y < H) hillTop[x] = y; }
    g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W; x += 1) g.lineTo(x, Math.min(H + 2, hillY(x)));
    g.lineTo(W, H); g.closePath();
    g.fillStyle = css(hillCol); g.fill();
    // soft rim light along the crest
    g.save(); g.clip();
    g.beginPath();
    for (let x = 0; x <= W; x += 1) g.lineTo(x, hillY(x));
    g.strokeStyle = css(rimCol, 0.9); g.lineWidth = 1.6; g.stroke();
    g.restore();

    // the sitter, slightly left of the peak
    const person = smoothBitmap(PERSON, S);
    const PW = person[0].length;
    const px = Math.round(peakX - 16 * S);
    let base = H;
    for (let x = px; x < px + PW; x++) base = Math.min(base, hillTop[x]);
    const top = base - person.length + 1;
    g.fillStyle = css(hillCol);
    person.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === '#') g.fillRect(px + x, top + y, 1, 1);
    });
    for (let x = px; x < px + PW; x++) g.fillRect(x, base, 1, Math.max(0, hillTop[x] - base + 1));
    // rim light on the up-left facing edges (face, head, knees), from the sky glow
    g.fillStyle = css(rimCol, 0.85);
    person.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        if (row[x] !== '#' || y > person.length * 0.7) continue;
        const up = y > 0 ? person[y - 1][x] : '.', left = x > 0 ? row[x - 1] : '.';
        if (up === '.' && left === '.') g.fillRect(px + x, top + y, 1, 1);
      }
    });

    // grass blades along the hill (animated each frame, drawn as fine anti-aliased lines)
    blades = [];
    for (let x = 0; x < W; x++) {
      if (hillTop[x] >= H - 1) continue;
      if (x >= px - 2 * S && x <= px + PW + 2 * S) continue; // keep the silhouette clean
      if (r() < 0.45) continue;
      blades.push({ x: x + 0.5, y: hillTop[x] + 1, h: (1.5 + r() * r() * 5.5) * S, phase: r() * 6.28, lean: (r() - 0.5) * 1.5 * S });
    }
  }

  function buildSprites() {
    bloom = glowSprite(64, [[0, 'rgba(210,250,255,0.95)'], [0.1, css(C.cyan, 0.6)], [0.32, css(C.teal, 0.2)], [0.6, css(C.violet, 0.08)], [1, 'rgba(0,0,0,0)']]);
    starGlow = glowSprite(32, [[0, 'rgba(255,255,255,0.9)'], [0.15, css(C.lav, 0.5)], [0.45, css(C.cyan, 0.12)], [1, 'rgba(0,0,0,0)']]);
    coreGlow = glowSprite(16, [[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(225,250,255,0.9)'], [1, 'rgba(95,227,240,0)']]);
  }

  // ---------- comet ----------
  const ION = [[0, C.lav], [0.05, C.cyan], [0.45, C.teal], [1, C.violet]];
  const DUST = [[0, C.cyan], [0.18, C.teal], [0.45, C.pink], [0.78, C.violet], [1, C.indigo]];
  const LUT_N = 128;
  const makeLUT = (stops) => {
    const lut = new Float32Array(LUT_N * 3);
    for (let i = 0; i < LUT_N; i++) lut.set(gradient(stops, i / (LUT_N - 1)), i * 3);
    return lut;
  };
  const PRISM = [[0, C.pink], [0.2, C.magenta], [0.38, hex('#7A5BEF')], [0.52, hex('#4F7DF5')], [0.66, C.cyan], [0.8, hex('#4FE0A8')], [1, C.teal]];
  const ionLUT = makeLUT(ION), dustLUT = makeLUT(DUST), prismLUT = makeLUT(PRISM);
  // lookup tables keep the per-pixel tail shader cheap
  const GAUSS_N = 512, GAUSS_MAX = 2.4, GAUSS_K = GAUSS_N / GAUSS_MAX;
  const gaussLUT = new Float32Array(GAUSS_N + 1).map((_, i) => Math.exp(-((i / GAUSS_K) ** 2)));
  const FADE_N = 256;
  const ionFade = new Float32Array(FADE_N + 1).map((_, i) => Math.pow(1 - i / FADE_N, 1.25));
  const dustFade = new Float32Array(FADE_N + 1).map((_, i) => Math.pow(1 - i / FADE_N, 1.1));
  const SIN_N = 1024, SIN_K = SIN_N / (Math.PI * 2);
  const sinLUT = new Float32Array(SIN_N).map((_, i) => Math.sin(i / SIN_K));
  const curveLUT = new Float32Array(FADE_N + 1).map((_, i) => Math.pow(i / FADE_N, 1.7));
  const fsin = (a) => sinLUT[((a * SIN_K) | 0) & (SIN_N - 1)];

  const comet = { x: 0, y: 0, dx: 0, dy: 0, L: 120 };
  function cometAt(time) {
    const L = Math.max(130 * S, W * 0.55);
    let dx = -1, dy = 0.22;
    const m = Math.hypot(dx, dy); dx /= m; dy /= m;
    const sx = W + 14 * S, sy = H * 0.01;
    const ex = -14 * S - L * Math.abs(dx); // far enough that the tail has gone too
    const D = (sx - ex) / Math.abs(dx);
    const u = (((time / COMET_PERIOD) % 1) + 1) % 1;
    comet.x = sx + dx * D * u; comet.y = sy + dy * D * u;
    comet.dx = dx; comet.dy = dy; comet.L = L;
  }

  // The tail is shaded per pixel on a 1/R-resolution buffer, then drawn with smoothing for a soft glow.
  const R = 3;
  function drawTail(time) {
    const { x: hx, y: hy, dx, dy, L } = comet;
    const nx = -dy, ny = dx;
    const curve = L * 0.14, Ld = L * 0.85;
    const tx = hx - dx * L, ty = hy - dy * L;
    const pad = 14 * S;
    const bx = Math.max(0, Math.floor((Math.min(hx, tx, tx + nx * curve) - pad) / R));
    const by = Math.max(0, Math.floor((Math.min(hy, ty, ty + ny * curve) - pad) / R));
    const ex = Math.min(TW, Math.ceil((Math.max(hx, tx) + pad) / R));
    const ey = Math.min(TH, Math.ceil((Math.max(hy, ty) + pad) / R));
    if (ex <= bx || ey <= by) return;

    const data = tailImg.data;
    const shift = Math.sin(time * 0.35) * 0.07; // slow colour drift along the tail
    const invS = 1 / S;
    for (let py = by; py < ey; py++) {
      const ry = py * R + R / 2 - hy;
      let i = (py * TW + bx) * 4;
      for (let px = bx; px < ex; px++, i += 4) {
        const rx = px * R + R / 2 - hx;
        const along = -(rx * dx + ry * dy);
        let r = 0, g = 0, b = 0;
        if (along > -8 * S && along < L) {
          const across = rx * nx + ry * ny;
          const t = Math.max(0, along) / L;
          const front = along < 0 ? Math.exp(-((along * invS / 3) ** 2)) : 1;
          // ion tail: straight, fine streamers, cyan -> teal
          const ti = (t * FADE_N) | 0;
          const wi = (1.4 + t * 7) * S;
          const q = across < 0 ? -across / wi : across / wi;
          if (q < GAUSS_MAX) {
            const stri = 0.6 + 0.4 * fsin(across * invS * 1.6 + along * invS * 0.03 - time * 0.6);
            const ai = gaussLUT[(q * GAUSS_K) | 0] * ionFade[ti] * front * (0.55 + 0.45 * stri) * 1.1;
            let k = ((t + shift) * (LUT_N - 1) + 0.5) | 0;
            k = (k < 0 ? 0 : k > LUT_N - 1 ? LUT_N - 1 : k) * 3;
            r += ionLUT[k] * ai; g += ionLUT[k + 1] * ai; b += ionLUT[k + 2] * ai;
          }
          // dust tail: broad, curving, teal -> pink -> violet
          if (along < Ld) {
            const td = Math.max(0, along) / Ld;
            const off = curveLUT[(td * FADE_N) | 0] * curve;
            const wd = (3 + td * 30) * S;
            const dd = (across - off) / wd;
            const p = dd < 0 ? -dd : dd;
            if (p < GAUSS_MAX) {
              const ad = gaussLUT[(p * GAUSS_K) | 0] * dustFade[(td * FADE_N) | 0] * front * 0.85 *
                (0.8 + 0.2 * fsin(dd * 5 + along * invS * 0.02 - time * 0.8)); // prismatic banding
              // colour runs across the tail like a prism, and fades to violet along it
              let k = ((dd / (2 * GAUSS_MAX) + 0.5 + shift) * (LUT_N - 1) + 0.5) | 0;
              k = (k < 0 ? 0 : k > LUT_N - 1 ? LUT_N - 1 : k) * 3;
              let k2 = ((td - shift) * (LUT_N - 1) + 0.5) | 0;
              k2 = (k2 < 0 ? 0 : k2 > LUT_N - 1 ? LUT_N - 1 : k2) * 3;
              const m = td * 0.6, pm = 1 - m;
              r += (prismLUT[k] * pm + dustLUT[k2] * m) * ad;
              g += (prismLUT[k + 1] * pm + dustLUT[k2 + 1] * m) * ad;
              b += (prismLUT[k + 2] * pm + dustLUT[k2 + 2] * m) * ad;
            }
          }
        }
        data[i] = r; data[i + 1] = g; data[i + 2] = b;
        data[i + 3] = r + g + b > 1 ? 255 : 0;
      }
    }
    tailCtx.putImageData(tailImg, 0, 0, bx, by, ex - bx, ey - by);
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(tailCanvas, bx, by, ex - bx, ey - by, bx * R, by * R, (ex - bx) * R, (ey - by) * R);
    ctx.imageSmoothingEnabled = false;
    ctx.globalCompositeOperation = 'source-over';
  }

  // sparkles shed by the comet head
  const PARTICLES = 120;
  const parts = Array.from({ length: PARTICLES }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, c: 0 }));
  const PART_STYLES = [css(C.cyan), css(C.pink), css(C.lav), css(C.teal)];
  let partCursor = 0;

  function drawHead(time, dt) {
    const { x, y, dx, dy } = comet;
    const pulse = 0.88 + 0.12 * Math.sin(time * 3.1);
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.9 * pulse;
    const s = (46 + Math.sin(time * 2.3) * 3) * S;
    ctx.drawImage(bloom, x - s / 2, y - s / 2, s, s);
    ctx.globalAlpha = 0.35;
    ctx.drawImage(bloom, x - 45 * S, y - 45 * S, 90 * S, 90 * S);
    ctx.globalAlpha = 1;
    const cs = 7 * S;
    ctx.drawImage(coreGlow, x - cs / 2, y - cs / 2, cs, cs);

    // sparkles
    const spawn = reduced ? 0.5 : 2;
    for (let n = Math.floor(spawn + Math.random()); n > 0; n--) {
      const p = parts[partCursor = (partCursor + 1) % PARTICLES];
      const sp = (6 + Math.random() * 14) * S, jitter = (Math.random() - 0.5) * 0.9;
      p.x = x; p.y = y;
      p.vx = (-dx - dy * jitter) * sp; p.vy = (-dy + dx * jitter) * sp;
      p.max = p.life = 0.8 + Math.random() * 1.6;
      p.c = (Math.random() * PART_STYLES.length) | 0;
    }
    ctx.imageSmoothingEnabled = false;
    for (const p of parts) {
      if (p.life <= 0) continue;
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt;
      ctx.globalAlpha = clamp(p.life / p.max, 0, 1) * 0.75;
      ctx.fillStyle = PART_STYLES[p.c];
      ctx.fillRect(Math.floor(p.x), Math.floor(p.y), 1, 1);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- shooting stars ----------
  const shooters = Array.from({ length: 3 }, () => ({ life: 0 }));
  let nextShooter = 2.5;
  function updateShooters(dt) {
    nextShooter -= dt;
    if (nextShooter <= 0) {
      nextShooter = reduced ? 12 + Math.random() * 16 : 2 + Math.random() * 4.5;
      const s = shooters.find((q) => q.life <= 0);
      if (s) {
        const left = Math.random() < 0.7; // mostly fall toward the left, like the comet
        s.x = W * (0.25 + Math.random() * 0.7); s.y = H * (0.03 + Math.random() * 0.35);
        const sp = (140 + Math.random() * 80) * S;
        const a = (left ? Math.PI - 0.45 : 0.45) + (Math.random() - 0.5) * 0.3;
        s.vx = Math.cos(a) * sp; s.vy = Math.sin(a) * sp;
        s.max = s.life = 0.45 + Math.random() * 0.35;
      }
    }
    for (const s of shooters) if (s.life > 0) { s.life -= dt; s.x += s.vx * dt; s.y += s.vy * dt; }
  }
  function drawShooters() {
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const s of shooters) {
      if (s.life <= 0) continue;
      const k = s.life / s.max, fade = Math.min(1, k * 3) * Math.min(1, (1 - k) * 6);
      const m = Math.hypot(s.vx, s.vy), len = 26 * S;
      const tx = s.x - (s.vx / m) * len, ty = s.y - (s.vy / m) * len;
      const grd = ctx.createLinearGradient(tx, ty, s.x, s.y);
      grd.addColorStop(0, 'rgba(242,138,208,0)');
      grd.addColorStop(0.6, css(C.cyan, 0.6));
      grd.addColorStop(1, 'rgba(255,255,255,1)');
      ctx.globalAlpha = fade;
      ctx.strokeStyle = grd;
      ctx.lineWidth = Math.max(1, S * 0.6);
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(s.x, s.y); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- per-frame drawing ----------
  function drawStars(time) {
    let style = -1;
    for (const s of stars) {
      if (s.bright) continue;
      const a = s.base * (0.55 + 0.45 * Math.sin(time * s.speed + s.phase));
      if (s.tint !== style) { style = s.tint; ctx.fillStyle = stars.tintStyles[style]; }
      ctx.globalAlpha = a;
      ctx.fillRect(s.x, s.y, 1, 1);
    }
    // bright stars: a soft glow with faint diffraction spikes
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    for (const s of stars) {
      if (!s.bright) continue;
      const tw = 0.6 + 0.4 * Math.sin(time * s.speed + s.phase);
      const sz = s.size * (0.85 + tw * 0.3);
      ctx.globalAlpha = s.base * tw;
      ctx.drawImage(starGlow, s.x + 0.5 - sz / 2, s.y + 0.5 - sz / 2, sz, sz);
      ctx.globalAlpha = s.base * tw * 0.35;
      ctx.fillStyle = PART_STYLES[2];
      ctx.fillRect(s.x - 2 * S, s.y, 4 * S + 1, 1);
      ctx.fillRect(s.x, s.y - 2 * S, 1, 4 * S + 1);
    }
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawClouds(time, layer) {
    ctx.imageSmoothingEnabled = true;
    for (const c of clouds) {
      if (c.layer !== layer) continue;
      const span = W + c.w;
      const x = Math.floor((((c.x0 - time * c.speed) % span) + span) % span) - c.w;
      const fade = Math.min(1, (performance.now() - c.born) / 800);
      ctx.globalAlpha = fade;
      ctx.drawImage(c.base, x, c.y, c.w, c.h);
      ctx.globalAlpha = 1;
      // brighten as the comet passes near
      const d = Math.hypot(x + c.w / 2 - comet.x, c.y + c.h / 2 - comet.y);
      const glow = Math.pow(clamp(1 - d / (55 * S + c.w * 0.6), 0, 1), 1.6);
      if (glow > 0.02) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = glow * 0.7 * fade;
        ctx.drawImage(c.lit, x, c.y, c.w, c.h);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
    }
  }

  const BLADE_STYLE = css(hex('#070920'));
  function drawGrass(time) {
    ctx.strokeStyle = BLADE_STYLE;
    ctx.lineWidth = 1;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    for (const b of blades) {
      const sway = Math.sin(time * 1.4 + b.x * 0.11 / S + b.phase * 0.3) * 1.2 * S * (b.h / (5 * S)) + b.lean;
      ctx.moveTo(b.x, b.y);
      ctx.quadraticCurveTo(b.x, b.y - b.h * 0.6, b.x + sway, b.y - b.h);
    }
    ctx.stroke();
  }

  let simTime = params.has('t') ? parseFloat(params.get('t')) || 0 : COMET_PERIOD * 0.26;

  function render() {
    const t = simTime;
    cometAt(t);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(skyLayer, 0, 0);
    drawStars(t);
    drawShooters();
    drawClouds(t, 0);
    drawTail(t);
    drawClouds(t, 1);
    drawHead(t, currentDt);
    drawClouds(t, 2);
    ctx.drawImage(groundLayer, 0, 0);
    drawGrass(t);
  }

  // ---------- loop: capped fps, paused while hidden ----------
  let raf = 0, last = 0, currentDt = 0;
  // 20 fps is plenty for a slow-moving sky and keeps CPU/GPU use low
  const interval = () => 1000 / (reduced ? 12 : 20);
  const timeScale = () => (reduced ? 0.35 : 1);

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!last) { last = now; return; }
    const elapsed = now - last;
    const iv = interval();
    if (elapsed < iv - 1) return;
    last = now - (elapsed % iv);
    currentDt = (Math.min(elapsed, 100) / 1000) * timeScale();
    simTime += currentDt;
    updateShooters(currentDt);
    render();
  }

  function start() { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }

  function setup() {
    H = clamp(Math.round(innerHeight / 2.5), 240, 480);
    S = H / 180;
    W = clamp(Math.round((H * innerWidth) / Math.max(1, innerHeight)), Math.round(H * 1.1), Math.round(H * 4.2));
    canvas.width = W; canvas.height = H;
    horizonY = Math.round(H * 0.84);
    buildSky(); buildStars(); buildClouds(); buildGround(); buildSprites();
    TW = Math.ceil(W / R); TH = Math.ceil(H / R);
    tailCanvas = makeCanvas(TW, TH);
    tailCtx = tailCanvas.getContext('2d');
    tailImg = tailCtx.createImageData(TW, TH);
    currentDt = 0;
    render();
  }

  let resizeTimer = 0;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(setup, 150);
  });
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  motionQuery.addEventListener('change', (e) => { reduced = e.matches; });

  setup();
  if (!document.hidden) start();
})();

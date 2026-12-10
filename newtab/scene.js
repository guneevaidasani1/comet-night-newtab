// Comet Night: a procedural, anime-inspired comet sky shown on a dot-matrix "screen".
// The scene is painted at cell resolution (~195 rows) and every canvas pixel becomes one dot.
// Everything here is generated in code; there are no image files.
'use strict';

(() => {
  const canvas = document.getElementById('sky');
  const ctx = canvas.getContext('2d', { alpha: false });
  const crt = document.querySelector('.crt');

  let W = 350, H = 196, S = 1, cell = 5;

  const params = new URLSearchParams(location.search);
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = motionQuery.matches;

  const COMET_PERIOD = 80; // seconds for one full pass (loops seamlessly)

  // ---------- helpers ----------
  const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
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
  function rng(seed) { // mulberry32
    return () => {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash2(x, y, seed) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  // value noise that repeats every `p` lattice cells in x (p = 0: no repeat), so cloud bands tile seamlessly
  function vnoise(x, y, seed, p = 0) {
    let xi = Math.floor(x); const yi = Math.floor(y), xf = x - xi, yf = y - yi;
    let xj = xi + 1;
    if (p) { xi = ((xi % p) + p) % p; xj = ((xj % p) + p) % p; }
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash2(xi, yi, seed), b = hash2(xj, yi, seed), c = hash2(xi, yi + 1, seed), d = hash2(xj, yi + 1, seed);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, seed, oct = 4, p = 0) {
    let s = 0, a = 0.5, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += a * vnoise(x * f, y * f, seed + i * 31, p * f); n += a; a *= 0.5; f *= 2; }
    return s / n;
  }
  // "billow" noise: folded octaves give rounded, cauliflower-like lobes
  function billow(x, y, seed, oct = 4, p = 0) {
    let s = 0, a = 0.5, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += a * Math.abs(2 * vnoise(x * f, y * f, seed + i * 31, p * f) - 1); n += a; a *= 0.5; f *= 2; }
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

  // ---------- palette (anime twilight: electric blue sky, white-lavender clouds, pink horizon) ----------
  const P = {
    top: hex('#040822'), deep: hex('#0A1452'), blue: hex('#1A2DB2'), electric: hex('#2B44DA'),
    violetBlue: hex('#4A3DC6'), orchid: hex('#9254CA'), magenta: hex('#C9579E'), blush: hex('#F5A3CE'),
    cyan: hex('#5FE3F0'), teal: hex('#3FC9B0'), pink: hex('#F28AD0'), lav: hex('#E6E0FF'), violet: hex('#5B3FA8'),
    wisp: hex('#8E9CF2'), ground: hex('#05081E'), rim: hex('#2D3596'),
  };
  const SKY = [[0, P.top], [0.15, P.deep], [0.36, P.blue], [0.55, P.electric], [0.7, P.violetBlue], [0.8, P.orchid], [0.9, P.magenta], [1, P.blush]];

  // ---------- world state ----------
  let skyLayer, groundLayer, grassLayer, grassCtx, tailCanvas, tailCtx, tailImg, litCanvas, litCtx;
  let stars = [], cloudLayers = [], blades = [];
  let hillTop, bloom, starGlow;

  // ---------- sky: gradient, warm horizon, high wispy clouds, thousands of faint stars ----------
  function buildSky() {
    skyLayer = makeCanvas(W, H);
    const g = skyLayer.getContext('2d');
    const img = g.createImageData(W, H), D = img.data;
    const ca = Math.cos(-0.32), sa = Math.sin(-0.32); // wisps lean along the comet's path
    for (let y = 0; y < H; y++) {
      const base = gradient(SKY, y / H);
      for (let x = 0; x < W; x++) {
        let c = base;
        // warm pink glow low on the left, where the horizon shows
        const wx = (x - W * 0.08) / (W * 0.55), wy = (y - H * 0.98) / (H * 0.32);
        c = mix(c, P.blush, Math.exp(-(wx * wx + wy * wy)) * 0.55);
        // high, thin wisps in the upper sky
        const u = x * ca - y * sa, v = x * sa + y * ca;
        const n = fbm(u / (40 * S), v / (16 * S), 5, 4);
        const wisp = smooth(0.5, 0.85, n) * smooth(H * 0.02, H * 0.15, y) * (1 - smooth(H * 0.4, H * 0.55, y));
        c = mix(c, P.wisp, wisp * 0.22);
        const d = BAYER[(y & 3) * 4 + (x & 3)] * 3;
        const i = (y * W + x) * 4;
        D[i] = c[0] + d; D[i + 1] = c[1] + d; D[i + 2] = c[2] + d; D[i + 3] = 255;
      }
    }
    const r = rng(77);
    const n = Math.round((W * H) / 9);
    for (let k = 0; k < n; k++) {
      const x = (r() * W) | 0, y = (r() * H * 0.82) | 0;
      if (r() > 0.55) continue;
      const fade = 1 - smooth(H * 0.45, H * 0.82, y);
      const a = (0.1 + r() * r() * 0.6) * fade;
      const tint = r() < 0.12 ? P.cyan : r() < 0.12 ? P.pink : P.lav;
      const i = (y * W + x) * 4;
      for (let ch = 0; ch < 3; ch++) D[i + ch] += (tint[ch] - D[i + ch]) * a;
    }
    g.putImageData(img, 0, 0);
  }

  function buildStars() {
    const r = rng(1234);
    const count = Math.round((W * H) / 260);
    stars = [];
    for (let i = 0; i < count; i++) {
      const y = Math.floor(Math.pow(r(), 1.4) * H * 0.7);
      const bright = r() < 0.05;
      stars.push({
        x: Math.floor(r() * W), y, bright,
        base: (bright ? 0.95 : 0.35 + r() * 0.5) * (1 - smooth(H * 0.35, H * 0.7, y) * 0.7),
        speed: 0.5 + r() * 2.4, phase: r() * Math.PI * 2, tint: (r() * 3) | 0,
      });
    }
  }

  // ---------- clouds: soft, painterly noise masses that tile horizontally and drift ----------
  // Each bank is a row of cumulus towers: flat bases, billowy noisy tops, gaps between clusters.
  const CLOUD_LAYERS = [
    { // far bank near the horizon: lower, hazier, pink-lit
      base: 0.9, tower: 0.2, seed: 11, speed: 0.35, alpha: 0.92, cover: 0.5, puff: 12,
      hi: hex('#FFE4F5'), body: hex('#8C7CE2'), shadow: hex('#4C3EB6'), pinkAmt: 0.85,
    },
    { // main bank: tall towers, white-lavender tops, electric-blue bodies, pink undersides
      base: 0.74, tower: 0.38, seed: 23, speed: 0.8, alpha: 0.98, cover: 0.45, puff: 16,
      hi: hex('#F7F6FF'), body: hex('#7186EC'), shadow: hex('#2C3AB6'), pinkAmt: 0.65,
    },
  ];

  function buildCloudLayer(cfg) {
    const TH = cfg.tower * H, baseY = cfg.base * H;
    const y0 = Math.max(0, Math.floor(baseY - TH * 1.45)), y1 = Math.min(H, Math.ceil(baseY + 4 * S)), h = y1 - y0;
    // periods that divide the width exactly, so each bank repeats with no seam as it drifts
    const perT = Math.max(2, Math.round(W / (55 * S))), sxT = W / perT;
    const perP = Math.max(2, Math.round(W / (cfg.puff * S))), sxP = W / perP;
    const tower = new Float32Array(W), baseLine = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const g = fbm(x / sxT, 3.3, cfg.seed + 3, 3, perT);
      const env = smooth(1 - cfg.cover - 0.25, 1 - cfg.cover + 0.35, g);
      tower[x] = TH * Math.pow(env, 0.7) * (0.75 + 0.25 * fbm(x / sxP, 9.1, cfg.seed + 5, 2, perP)); // rounded humps, not peaks
      baseLine[x] = baseY + (fbm(x / sxP, 1.7, cfg.seed + 9, 2, perP) - 0.5) * 3 * S;
    }
    const dens = new Float32Array(W * h).fill(-1);
    for (let yy = 0; yy < h; yy++) {
      const y = y0 + yy;
      for (let x = 0; x < W; x++) {
        const T = tower[x];
        if (T < 1) continue;
        const sH = (baseLine[x] - y) / T; // 0 at the base, 1 at the top of the tower
        if (sH < -0.2 || sH > 1.45) continue;
        const n = 0.6 * (1 - billow(x / sxP, y / (cfg.puff * S), cfg.seed, 3, perP)) + 0.4 * fbm(x / sxP, y / (cfg.puff * S), cfg.seed + 2, 3, perP);
        dens[yy * W + x] = ((1 - sH) * 0.9 + (n - 0.5) * 0.95) * smooth(-0.1, 0.06, sH);
      }
    }
    const base = makeCanvas(W, h), lit = makeCanvas(W, h);
    const bg = base.getContext('2d'), lg = lit.getContext('2d');
    const bi = bg.createImageData(W, h), li = lg.createImageData(W, h);
    const lx = Math.round(1 * S), ly = Math.round(2 * S); // light from above, slightly right (the comet)
    const pink = mix(P.pink, P.magenta, 0.2);
    for (let yy = 0; yy < h; yy++) {
      const y = y0 + yy;
      for (let x = 0; x < W; x++) {
        const d = dens[yy * W + x];
        const a = smooth(0.12, 0.3, d);
        if (a <= 0.01) continue;
        const ly2 = yy - ly;
        const dl = ly2 < 0 ? -1 : dens[ly2 * W + ((x + lx) % W)];
        const edge = d - Math.max(dl, -0.2); // > 0 where the surface faces the light
        const T = Math.max(1, tower[x]);
        const sH = clamp((baseLine[x] - y) / T, 0, 1);
        const hi = smooth(0.05, 0.3, edge);
        // puffy lobes inside the mass: bright rounded tops, blue crevices between them
        const lobe = 1 - billow(x / (sxP * 0.55), y / (cfg.puff * S * 0.55), cfg.seed + 17, 2, perP * 2);
        let c = mix(cfg.shadow, cfg.body, smooth(-0.1, 0.5, sH) * 0.7 + lobe * 0.3);
        c = mix(c, cfg.hi, Math.min(1, hi * 0.9 + smooth(0.55, 0.95, lobe) * 0.55 * smooth(0, 0.6, sH) + smooth(0.5, 1, sH) * 0.25));
        c = mix(c, cfg.shadow, smooth(0.35, 0.1, lobe) * 0.35);
        c = mix(c, pink, smooth(0.35, 0, sH) * cfg.pinkAmt * (1 - hi * 0.5)); // glow from the horizon below
        const i = (yy * W + x) * 4;
        bi.data[i] = c[0]; bi.data[i + 1] = c[1]; bi.data[i + 2] = c[2];
        bi.data[i + 3] = a * cfg.alpha * 255;
        const lc = mix(P.cyan, [255, 255, 255], hi * 0.6);
        li.data[i] = lc[0]; li.data[i + 1] = lc[1]; li.data[i + 2] = lc[2];
        li.data[i + 3] = a * (0.12 + hi * 0.88) * 255;
      }
    }
    bg.putImageData(bi, 0, 0);
    lg.putImageData(li, 0, 0);
    return { base, lit, y0, h, speed: cfg.speed * S, born: performance.now() };
  }

  // Clouds are built one layer per task after the first frame, then fade in.
  let cloudGen = 0;
  function buildClouds() {
    cloudLayers = [];
    const gen = ++cloudGen;
    let i = 0;
    const pump = () => {
      if (gen !== cloudGen || i >= CLOUD_LAYERS.length) return;
      cloudLayers.push(buildCloudLayer(CLOUD_LAYERS[i++]));
      setTimeout(pump, 0);
    };
    setTimeout(pump, 0);
  }

  // ---------- ground: a grassy slope rising to the right, with someone sitting on it ----------
  // In profile: sitting with a knee drawn up, arm resting on it, facing the comet.
  const PERSON = [
    '..........###...',
    '.........#####..',
    '.........#####..',
    '.........#####..',
    '..........###...',
    '.........####...',
    '........######..',
    '.......#######..',
    '......########..',
    '....##.#######..',
    '...###..######..',
    '..####...#####..',
    '..###....######.',
    '..###....######.',
    '.####...#######.',
    '################',
    '################',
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
        const v = at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) + at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy;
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
    const hillY = (x) => H * (0.99 - 0.2 * Math.pow(x / W, 1.15)) + Math.sin(x / (9 * S)) * 0.8 * S +
      (fbm(x / (12 * S), 4.5, 44, 3) - 0.5) * 4 * S;
    hillTop = new Int16Array(W);
    for (let x = 0; x < W; x++) hillTop[x] = Math.round(hillY(x));
    for (let x = 0; x < W; x++) {
      const top = hillTop[x];
      g.fillStyle = css(mix(P.ground, P.rim, 0.25)); g.fillRect(x, top, 1, 1);
      g.fillStyle = css(P.ground); g.fillRect(x, top + 1, 1, H - top);
    }
    // the person, sitting on the slope
    const fig = smoothBitmap(PERSON, 1.3 * S);
    const PW = fig[0].length, PH = fig.length;
    const px = Math.round(W * 0.74 - PW / 2);
    let base = H;
    for (let x = px; x < px + PW; x++) base = Math.min(base, hillTop[x]);
    const top = base - PH + Math.round(2 * S); // lower body sits in the grass
    g.fillStyle = css(P.ground);
    fig.forEach((row, y) => { for (let x = 0; x < PW; x++) if (row[x] === '#') g.fillRect(px + x, top + y, 1, 1); });
    for (let x = px; x < px + PW; x++) g.fillRect(x, top + PH, 1, Math.max(0, hillTop[x] - top - PH + 2));
    // faint sky-light along the hair and the shoulders
    g.fillStyle = css(P.rim, 0.85);
    fig.forEach((row, y) => {
      for (let x = 0; x < PW; x++) {
        if (row[x] !== '#' || y > PH * 0.6) continue;
        const up = y > 0 ? fig[y - 1][x] : '.', left = x > 0 ? row[x - 1] : '.';
        if (up === '.' || (left === '.' && x < PW / 2)) g.fillRect(px + x, top + y, 1, 1);
      }
    });

    // tall grass along the slope: thin, curving blades in clumps; some catch the light
    blades = [];
    for (let x = -6; x < W + 6; x++) {
      const hx = clamp(x, 0, W - 1);
      const near = clamp(x / W, 0, 1); // the slope comes closer on the right
      const clump = fbm(x / (6 * S), 1.5, 61, 3); // smooth variation in height along the hill
      const count = r() < 0.8 ? 1 : 0;
      for (let k = 0; k < count; k++) {
        let h = (1.5 + clump * clump * (5 + near * 12) + r() * r() * 6) * S;
        if (x > px - 2 && x < px + PW + 2) h = Math.min(Math.max(h, 2 * S), 4 * S); // grass in front of the sitter
        blades.push({
          x, y: hillTop[hx] + 1 + Math.floor(r() * 2 * S), h,
          bend: (0.15 + r() * 0.3) * h * (r() < 0.8 ? 1 : -1), phase: r() * 6.28, lit: r() < 0.14, litAt: 0.5 + r() * 0.5,
        });
      }
    }
    // tall foreground grass at the bottom-right
    for (let k = 0; k < Math.round(W * 0.1); k++) {
      const x = Math.round(W * (0.6 + r() * 0.42));
      const h = (10 + r() * 20) * S;
      blades.push({ x, y: H + 2, h, bend: (0.1 + r() * 0.35) * h * (r() < 0.75 ? 1 : -1), phase: r() * 6.28, lit: r() < 0.18, litAt: 0.5 + r() * 0.5 });
    }
  }

  function buildSprites() {
    bloom = glowSprite(64, [[0, 'rgba(235,252,255,1)'], [0.1, 'rgba(150,240,255,0.7)'], [0.3, css(P.cyan, 0.22)], [0.6, css(P.violet, 0.08)], [1, 'rgba(0,0,0,0)']]);
    starGlow = glowSprite(16, [[0, 'rgba(255,255,255,1)'], [0.3, css(P.lav, 0.45)], [1, 'rgba(0,0,0,0)']]);
  }

  // ---------- comet ----------
  const LUT_N = 128;
  const makeLUT = (stops) => {
    const lut = new Float32Array(LUT_N * 3);
    for (let i = 0; i < LUT_N; i++) lut.set(gradient(stops, i / (LUT_N - 1)), i * 3);
    return lut;
  };
  // across the tail like a prism: pink edge, white core, cyan-green, blue, violet
  const PRISM = makeLUT([
    [0, hex('#F28AD0')], [0.16, hex('#FF7FC8')], [0.32, hex('#F6E6FF')], [0.44, hex('#FFFFFF')],
    [0.56, hex('#7FF2F0')], [0.68, hex('#4FE6A8')], [0.82, hex('#4F7DF5')], [1, hex('#7A5BEF')],
  ]);
  const GAUSS_N = 512, GAUSS_MAX = 2.4, GAUSS_K = GAUSS_N / GAUSS_MAX;
  const gaussLUT = new Float32Array(GAUSS_N + 1).map((_, i) => Math.exp(-((i / GAUSS_K) ** 2)));
  const bandLUT = new Float32Array(GAUSS_N + 1).map((_, i) => Math.exp(-((i / GAUSS_K) ** 4)));
  const FADE_N = 256;
  const fadeLUT = new Float32Array(FADE_N + 1).map((_, i) => Math.pow(1 - i / FADE_N, 0.7));
  const curveLUT = new Float32Array(FADE_N + 1).map((_, i) => Math.pow(i / FADE_N, 1.8));
  const SIN_N = 1024, SIN_K = SIN_N / (Math.PI * 2);
  const sinLUT = new Float32Array(SIN_N).map((_, i) => Math.sin(i / SIN_K));
  const fsin = (a) => sinLUT[((a * SIN_K) | 0) & (SIN_N - 1)];

  const comet = { x: 0, y: 0, dx: 0, dy: 0, L: 120 };
  function cometAt(time) {
    const L = Math.max(150 * S, W * 0.8); // long sweeping tail
    let dx = -1, dy = 0.3;
    const m = Math.hypot(dx, dy); dx /= m; dy /= m;
    const sx = W + 6 * S, sy = H * 0.05;
    const ex = -10 * S - L * Math.abs(dx) * 0.9;
    const D = (sx - ex) / Math.abs(dx);
    const u = (((time / COMET_PERIOD) % 1) + 1) % 1;
    comet.x = sx + dx * D * u; comet.y = sy + dy * D * u;
    comet.dx = dx; comet.dy = dy; comet.L = L;
  }

  function drawTail(time) {
    const { x: hx, y: hy, dx, dy, L } = comet;
    const nx = -dy, ny = dx; // perpendicular, pointing up-left
    const curve = -L * 0.16; // the tail arcs upward toward the top-right
    const tx = hx - dx * L, ty = hy - dy * L;
    const pad = 34 * S;
    const bx = Math.max(0, Math.floor(Math.min(hx, tx) - pad));
    const by = Math.max(0, Math.floor(Math.min(hy, ty + ny * curve, ty) - pad));
    const ex = Math.min(W, Math.ceil(Math.max(hx, tx) + pad));
    const ey = Math.min(H, Math.ceil(Math.max(hy, ty) + pad));
    if (ex <= bx || ey <= by) return;
    const data = tailImg.data;
    const invS = 1 / S;
    for (let py = by; py < ey; py++) {
      const ry = py + 0.5 - hy;
      let i = (py * W + bx) * 4;
      for (let px = bx; px < ex; px++, i += 4) {
        const rx = px + 0.5 - hx;
        const along = -(rx * dx + ry * dy);
        let r = 0, g = 0, b = 0;
        if (along > -6 * S && along < L) {
          const t = Math.max(0, along) / L;
          const ti = (t * FADE_N) | 0;
          const across = rx * nx + ry * ny - curveLUT[ti] * curve;
          const front = along < 0 ? Math.exp(-((along * invS / 2.5) ** 2)) : 1;
          // the wide prismatic dust tail
          const wd = (3 + t * 40) * S;
          const dd = across / wd, p = dd < 0 ? -dd : dd;
          if (p < GAUSS_MAX) {
            const band = 0.75 + 0.25 * fsin(dd * 9 + along * invS * 0.015 - time * 0.7);
            const a = bandLUT[(p * GAUSS_K) | 0] * fadeLUT[ti] * front * band * 0.95;
            let k = ((-dd / (2 * GAUSS_MAX) + 0.5) * (LUT_N - 1) + 0.5) | 0;
            k = (k < 0 ? 0 : k > LUT_N - 1 ? LUT_N - 1 : k) * 3;
            r += PRISM[k] * a; g += PRISM[k + 1] * a; b += PRISM[k + 2] * a;
          }
          // a second, fainter pink-violet stream running alongside
          if (t > 0.08) {
            const w2 = (2 + t * 22) * S;
            const d2 = (across - wd * 1.55) / w2, p2 = d2 < 0 ? -d2 : d2;
            if (p2 < GAUSS_MAX) {
              const a = gaussLUT[(p2 * GAUSS_K) | 0] * fadeLUT[ti] * smooth(0.08, 0.3, t) * 0.55;
              r += 214 * a; g += 120 * a; b += 230 * a;
            }
          }
          // a bright, thin core streak
          const q = (across < 0 ? -across : across) / ((0.7 + t * 2.5) * S);
          if (q < GAUSS_MAX) {
            const a = gaussLUT[(q * GAUSS_K) | 0] * fadeLUT[ti] * fadeLUT[ti] * front * 0.7;
            r += 210 * a; g += 248 * a; b += 255 * a;
          }
        }
        data[i] = r; data[i + 1] = g; data[i + 2] = b;
        data[i + 3] = r + g + b > 1 ? 255 : 0;
      }
    }
    tailCtx.putImageData(tailImg, 0, 0, bx, by, ex - bx, ey - by);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(tailCanvas, bx, by, ex - bx, ey - by, bx, by, ex - bx, ey - by);
    ctx.globalCompositeOperation = 'source-over';
  }

  const PARTICLES = 60;
  const parts = Array.from({ length: PARTICLES }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, c: 0 }));
  const PART_STYLES = [css(P.cyan), css(P.pink), css(P.lav), 'rgba(255,255,255,1)'];
  let partCursor = 0;

  function drawHead(time, dt) {
    const { x, y, dx, dy } = comet;
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    const pulse = 0.9 + 0.1 * Math.sin(time * 2.7);
    ctx.globalAlpha = pulse;
    const s = 34 * S;
    ctx.drawImage(bloom, x - s / 2, y - s / 2, s, s);
    ctx.globalAlpha = 0.4 * pulse;
    ctx.drawImage(bloom, x - 40 * S, y - 40 * S, 80 * S, 80 * S);
    ctx.imageSmoothingEnabled = false;
    const spawn = reduced ? 0.3 : 0.9;
    for (let n = Math.floor(spawn + Math.random()); n > 0; n--) {
      const p = parts[partCursor = (partCursor + 1) % PARTICLES];
      const sp = (4 + Math.random() * 9) * S, jitter = (Math.random() - 0.5) * 1.2;
      p.x = x; p.y = y;
      p.vx = (-dx - dy * jitter) * sp; p.vy = (-dy + dx * jitter) * sp;
      p.max = p.life = 0.8 + Math.random() * 1.6;
      p.c = (Math.random() * PART_STYLES.length) | 0;
    }
    for (const p of parts) {
      if (p.life <= 0) continue;
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt;
      ctx.globalAlpha = clamp(p.life / p.max, 0, 1) * 0.8;
      ctx.fillStyle = PART_STYLES[p.c];
      ctx.fillRect(Math.floor(p.x), Math.floor(p.y), 1, 1);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(Math.floor(x) - 1, Math.floor(y), 3, 1);
    ctx.fillRect(Math.floor(x), Math.floor(y) - 1, 1, 3);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- shooting stars ----------
  const shooters = Array.from({ length: 3 }, () => ({ life: 0 }));
  let nextShooter = 2;
  function updateShooters(dt) {
    nextShooter -= dt;
    if (nextShooter <= 0) {
      nextShooter = reduced ? 12 + Math.random() * 16 : 2.5 + Math.random() * 5;
      const s = shooters.find((q) => q.life <= 0);
      if (s) {
        s.x = W * (0.3 + Math.random() * 0.7); s.y = H * (0.02 + Math.random() * 0.3);
        const sp = (110 + Math.random() * 60) * S;
        const a = Math.PI - 0.5 + (Math.random() - 0.5) * 0.3; // down-left, like the comet
        s.vx = Math.cos(a) * sp; s.vy = Math.sin(a) * sp;
        s.max = s.life = 0.5 + Math.random() * 0.4;
      }
    }
    for (const s of shooters) if (s.life > 0) { s.life -= dt; s.x += s.vx * dt; s.y += s.vy * dt; }
  }
  function drawShooters() {
    ctx.globalCompositeOperation = 'lighter';
    for (const s of shooters) {
      if (s.life <= 0) continue;
      const k = s.life / s.max, fade = Math.min(1, k * 3) * Math.min(1, (1 - k) * 6);
      const m = Math.hypot(s.vx, s.vy), ux = s.vx / m, uy = s.vy / m;
      const len = Math.round(12 * S);
      for (let i = 0; i < len; i++) {
        ctx.globalAlpha = fade * (1 - i / len) * 0.95;
        ctx.fillStyle = i < 2 ? '#ffffff' : i < len / 2 ? PART_STYLES[0] : PART_STYLES[1];
        ctx.fillRect(Math.floor(s.x - ux * i), Math.floor(s.y - uy * i), 1, 1);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- per-frame drawing ----------
  const STAR_STYLES = [css(P.lav), css(P.cyan), css(P.pink)];
  function drawStars(time) {
    for (const s of stars) {
      const tw = 0.5 + 0.5 * Math.sin(time * s.speed + s.phase);
      ctx.fillStyle = STAR_STYLES[s.tint];
      ctx.globalAlpha = s.base * tw;
      ctx.fillRect(s.x, s.y, 1, 1);
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    for (const s of stars) {
      if (!s.bright) continue;
      const tw = 0.55 + 0.45 * Math.sin(time * s.speed + s.phase);
      ctx.globalAlpha = s.base * tw * 0.8;
      ctx.drawImage(starGlow, s.x - 2.5, s.y - 2.5, 6, 6);
    }
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawClouds(time) {
    const now = performance.now();
    for (const L of cloudLayers) {
      const fade = Math.min(1, (now - L.born) / 900);
      const off = Math.floor((((time * L.speed) % W) + W) % W);
      ctx.globalAlpha = fade;
      ctx.drawImage(L.base, -off, L.y0);
      ctx.drawImage(L.base, W - off, L.y0);
      // the comet lights the cloud tops near it
      const R = 70 * S;
      const cy = comet.y - L.y0;
      if (comet.x > -R && comet.x < W + R && cy < L.h + R) {
        litCtx.globalCompositeOperation = 'copy';
        litCtx.drawImage(L.lit, -off, 0);
        litCtx.globalCompositeOperation = 'source-over';
        litCtx.drawImage(L.lit, W - off, 0);
        litCtx.globalCompositeOperation = 'destination-in';
        const grd = litCtx.createRadialGradient(comet.x, cy, 0, comet.x, cy, R);
        grd.addColorStop(0, 'rgba(0,0,0,0.9)');
        grd.addColorStop(1, 'rgba(0,0,0,0)');
        litCtx.fillStyle = grd;
        litCtx.fillRect(0, 0, W, L.h);
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(litCanvas, 0, 0, W, L.h, 0, L.y0, W, L.h);
        ctx.globalCompositeOperation = 'source-over';
      }
    }
    ctx.globalAlpha = 1;
  }

  // grass is redrawn every other frame into its own layer
  const GRASS = css(P.ground), GRASS_TIP = css(hex('#C9C2FF'));
  function paintGrass(time) {
    grassCtx.clearRect(0, 0, W, H);
    grassCtx.fillStyle = GRASS;
    for (const b of blades) {
      const sway = Math.sin(time * 1.2 + b.x * 0.08 + b.phase) * 0.1 * b.h;
      const n = Math.max(1, Math.round(b.h));
      let lastX = b.x;
      for (let j = 0; j <= n; j++) {
        const t = j / n;
        const x = Math.round(b.x + (b.bend + sway) * t * t);
        const y = b.y - j;
        grassCtx.fillRect(Math.min(x, lastX), y, Math.abs(x - lastX) + 1, 1); // keep the blade connected
        lastX = x;
      }
    }
    grassCtx.fillStyle = GRASS_TIP;
    for (const b of blades) {
      if (!b.lit) continue;
      const sway = Math.sin(time * 1.2 + b.x * 0.08 + b.phase) * 0.1 * b.h;
      const t = b.litAt, j = Math.round(b.h * t);
      grassCtx.globalAlpha = 0.45 + 0.4 * Math.sin(time * 1.7 + b.phase);
      grassCtx.fillRect(Math.round(b.x + (b.bend + sway) * t * t), b.y - j, 1, 1);
    }
    grassCtx.globalAlpha = 1;
  }

  let simTime = params.has('t') ? parseFloat(params.get('t')) || 0 : COMET_PERIOD * 0.22;
  let frameNo = 0;

  function render() {
    const t = simTime;
    cometAt(t);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(skyLayer, 0, 0);
    drawStars(t);
    drawShooters();
    drawTail(t);
    drawHead(t, currentDt);
    drawClouds(t);
    ctx.drawImage(groundLayer, 0, 0);
    if (frameNo++ % 2 === 0) paintGrass(t);
    ctx.drawImage(grassLayer, 0, 0);
  }

  // ---------- loop: capped fps, paused while hidden ----------
  let raf = 0, last = 0, currentDt = 0;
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
    // one canvas pixel = one dot cell; keep cell * devicePixelRatio a whole number so dots stay crisp
    const dpr = window.devicePixelRatio || 1;
    const cellDev = clamp(Math.round((innerHeight * dpr) / 195), 3, 14);
    cell = cellDev / dpr;
    W = Math.ceil(innerWidth / cell); H = Math.ceil(innerHeight / cell);
    S = H / 180;
    canvas.width = W; canvas.height = H;
    canvas.style.width = `${W * cell}px`; canvas.style.height = `${H * cell}px`;
    crt.style.setProperty('--cell', `${cell}px`);
    crt.style.width = `${W * cell}px`; crt.style.height = `${H * cell}px`;
    buildSky(); buildStars(); buildGround(); buildSprites();
    tailCanvas = makeCanvas(W, H); tailCtx = tailCanvas.getContext('2d'); tailImg = tailCtx.createImageData(W, H);
    litCanvas = makeCanvas(W, H); litCtx = litCanvas.getContext('2d');
    grassLayer = makeCanvas(W, H); grassCtx = grassLayer.getContext('2d');
    buildClouds();
    currentDt = 0; frameNo = 0;
    paintGrass(simTime);
    render();
  }

  let resizeTimer = 0;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(setup, 150); });
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  motionQuery.addEventListener('change', (e) => { reduced = e.matches; });

  setup();
  if (!document.hidden) start();
})();

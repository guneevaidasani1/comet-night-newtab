// Comet Night: a procedural pixel-art night sky rendered at low resolution and upscaled.
// Everything here is generated in code; there are no image files.
'use strict';

(() => {
  const canvas = document.getElementById('sky');
  const ctx = canvas.getContext('2d', { alpha: false });

  const H = 180; // internal height; width follows the screen's aspect ratio
  let W = 320;

  const params = new URLSearchParams(location.search);
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = motionQuery.matches;

  const COMET_PERIOD = 48; // seconds for one full pass (loops seamlessly)

  // ---------- palette ----------
  const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const C = {
    navy: hex('#0B1030'), indigo: hex('#1C1F5E'), violet: hex('#5B3FA8'),
    cyan: hex('#5FE3F0'), teal: hex('#3FC9B0'), pink: hex('#F28AD0'),
    magenta: hex('#C9579E'), lav: hex('#E6E0FF'),
  };
  const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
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

  const makeCanvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  };

  // ---------- world state (rebuilt on resize) ----------
  let skyLayer, groundLayer, tailCanvas, tailCtx, tailImg;
  let stars = [], clouds = [], blades = [];
  let hillTop; // Int16Array: y of the front hill surface per column (H = none)
  let horizonY;
  let bloom; // pre-rendered soft glow sprite

  const SKY_STOPS = () => [
    [0, C.navy], [0.34, C.indigo], [0.6, C.violet], [0.76, C.magenta], [0.9, C.pink], [1, C.pink],
  ];

  function buildSky() {
    skyLayer = makeCanvas(W, H);
    const g = skyLayer.getContext('2d');
    const img = g.createImageData(W, H);
    const stops = SKY_STOPS();
    const STEP = 7; // channel quantisation step -> visible, dithered pixel-art bands
    for (let y = 0; y < H; y++) {
      const base = gradient(stops, y / (horizonY + 6));
      for (let x = 0; x < W; x++) {
        const d = BAYER[(y & 3) * 4 + (x & 3)];
        // a broad, faint glow centred low on the right, where the hill sits
        const gx = (x - W * 0.62) / (W * 0.7), gy = (y - horizonY) / (H * 0.55);
        const glow = Math.max(0, 1 - gx * gx - gy * gy) * 14;
        const i = (y * W + x) * 4;
        img.data[i] = Math.round((base[0] + glow) / STEP + d) * STEP;
        img.data[i + 1] = Math.round((base[1] + glow * 0.4) / STEP + d) * STEP;
        img.data[i + 2] = Math.round((base[2] + glow * 0.8) / STEP + d) * STEP;
        img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }

  function buildStars() {
    const r = rng(1234);
    const count = Math.round((W * H) / 105);
    const tints = [C.lav, C.lav, C.lav, C.cyan, C.pink, mix(C.lav, C.cyan, 0.5)];
    stars = [];
    for (let i = 0; i < count; i++) {
      const y = Math.floor(Math.pow(r(), 1.35) * horizonY * 0.95);
      const fade = clamp((horizonY - y) / (H * 0.35), 0.15, 1); // dimmer near the glowing horizon
      const bright = r() < 0.045;
      stars.push({
        x: Math.floor(r() * W), y,
        base: (bright ? 0.85 : 0.25 + r() * 0.5) * fade,
        speed: 0.6 + r() * 2.6, phase: r() * Math.PI * 2,
        tint: bright ? 0 : (r() * tints.length) | 0, bright,
      });
    }
    stars.sort((a, b) => a.tint - b.tint);
    stars.tintStyles = tints.map((c) => css(c));
  }

  // A fluffy cloud sprite: a union of circles with a flat base, shaded in three tones.
  function cloudSprite(r, w, h, pal) {
    const blobs = [];
    const n = 3 + Math.floor(w / 9);
    const maxR = (h - 3) / 1.75;
    for (let i = 0; i < n; i++) {
      const cx = 4 + ((i + 0.5) / n) * (w - 8) + (r() - 0.5) * 4;
      const env = Math.pow(Math.sin((Math.PI * cx) / w), 0.7); // taller in the middle
      const rad = Math.max(2.5, maxR * env * (0.6 + r() * 0.4));
      blobs.push([cx, h - 2 - rad * 0.75, rad]);
    }
    blobs.push([w / 2 + (r() - 0.5) * w * 0.2, h - 2 - maxR * 0.75, maxR]); // main dome
    const filled = (x, y) => {
      if (y > h - 2 || y < 0 || x < 0 || x >= w) return false;
      for (const [cx, cy, rad] of blobs) if ((x - cx) ** 2 + (y - cy) ** 2 <= rad * rad) return true;
      return false;
    };
    const base = makeCanvas(w, h), lit = makeCanvas(w, h);
    const bg = base.getContext('2d'), lg = lit.getContext('2d');
    const bi = bg.createImageData(w, h), li = lg.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!filled(x, y)) continue;
      const top = !filled(x, y - 1) || !filled(x, y - 2);
      const shadow = y >= h - 4 || !filled(x, y + 2);
      const d = BAYER[(y & 3) * 4 + (x & 3)];
      let c, lc, la;
      if (top) { c = pal.hi; lc = C.cyan; la = 230; }
      else if (shadow) { c = d > 0.1 ? pal.body : pal.lo; lc = C.violet; la = 70; }
      else { c = (!filled(x, y - 3) && d > -0.2) ? pal.hi : pal.body; lc = C.pink; la = 120; }
      const i = (y * w + x) * 4;
      bi.data.set([c[0], c[1], c[2], pal.alpha * 255], i);
      li.data.set([lc[0], lc[1], lc[2], la], i);
    }
    bg.putImageData(bi, 0, 0);
    lg.putImageData(li, 0, 0);
    return { base, lit };
  }

  function buildClouds() {
    const r = rng(99);
    const layers = [
      { n: 3, w: [40, 70], h: [9, 13], y: [0.64, 0.74], speed: 0.5, pal: { hi: hex('#7A5CC0'), body: hex('#4F3A98'), lo: hex('#3A2C7C'), alpha: 0.75 } },
      { n: 3, w: [34, 60], h: [11, 16], y: [0.4, 0.58], speed: 1.0, pal: { hi: hex('#C3A8F0'), body: hex('#8A6CC8'), lo: hex('#634BA8'), alpha: 0.8 } },
      { n: 2, w: [44, 72], h: [14, 20], y: [0.47, 0.6], speed: 1.7, pal: { hi: hex('#F6CBEB'), body: hex('#C892D8'), lo: hex('#9466B8'), alpha: 0.85 } },
    ];
    clouds = [];
    const scale = Math.max(1, W / 320);
    layers.forEach((L, li) => {
      const count = Math.round(L.n * scale);
      for (let i = 0; i < count; i++) {
        const w = Math.round(L.w[0] + r() * (L.w[1] - L.w[0]));
        const h = Math.round(L.h[0] + r() * (L.h[1] - L.h[0]));
        const s = cloudSprite(r, w, h, L.pal);
        clouds.push({
          ...s, w, h, layer: li, speed: L.speed * (0.8 + r() * 0.4),
          x0: ((i + r() * 0.6) / count) * (W + w), y: Math.round(H * (L.y[0] + r() * (L.y[1] - L.y[0]))),
        });
      }
    });
  }

  // The person on the hill: sitting with knees up, facing left toward the comet, head tilted back.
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

  function buildGround() {
    groundLayer = makeCanvas(W, H);
    const g = groundLayer.getContext('2d');
    const r = rng(42);

    // far ridge across the whole horizon, hazy violet
    const farCol = hex('#2A1D5E'), farRim = hex('#4A3388');
    const farTop = new Int16Array(W);
    for (let x = 0; x < W; x++) {
      farTop[x] = Math.round(horizonY + Math.sin(x * 0.045) * 3 + Math.sin(x * 0.013 + 1) * 4 + Math.sin(x * 0.11) * 1);
    }
    for (let x = 0; x < W; x++) {
      g.fillStyle = css(farCol); g.fillRect(x, farTop[x], 1, H - farTop[x]);
      g.fillStyle = css(farRim); g.fillRect(x, farTop[x], 1, 1);
    }
    // nearer dark band
    const midCol = hex('#130F3A');
    for (let x = 0; x < W; x++) {
      const y = Math.round(H * 0.93 + Math.sin(x * 0.03 + 2) * 2.5 + Math.sin(x * 0.09) * 1);
      g.fillStyle = css(midCol); g.fillRect(x, y, 1, H - y);
    }

    // front hill, bottom-right
    const hillCol = hex('#070920'), rimCol = hex('#2B2470');
    const peakX = W * 0.8;
    hillTop = new Int16Array(W).fill(H);
    for (let x = 0; x < W; x++) {
      const k = (x - peakX) / Math.max(90, W * 0.3);
      const y = Math.round(H * 0.7 + k * k * H * 0.22 + Math.sin(x * 0.21) * 0.8 + Math.sin(x * 0.07) * 1.2);
      if (y < H) hillTop[x] = y;
    }
    for (let x = 0; x < W; x++) {
      if (hillTop[x] >= H) continue;
      g.fillStyle = css(hillCol); g.fillRect(x, hillTop[x], 1, H - hillTop[x]);
      g.fillStyle = css(rimCol); g.fillRect(x, hillTop[x], 1, 1);
      if (BAYER[(x & 3) * 4] > -0.1) { g.fillStyle = css(rimCol, 0.5); g.fillRect(x, hillTop[x] + 1, 1, 1); }
    }

    // the sitter, slightly left of the peak
    const PW = PERSON[0].length;
    const px = Math.round(peakX - 16);
    let base = H;
    for (let x = px; x < px + PW; x++) base = Math.min(base, hillTop[x]);
    const top = base - PERSON.length + 1;
    g.fillStyle = css(hillCol);
    PERSON.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === '#') g.fillRect(px + x, top + y, 1, 1);
    });
    for (let x = px; x < px + PW; x++) g.fillRect(x, base, 1, Math.max(0, hillTop[x] - base + 1)); // sit flush on the slope
    // a whisper of rim light on the face and shoulders, from the sky glow
    g.fillStyle = css(rimCol);
    g.fillRect(px + 5, top + 1, 1, 2);
    g.fillRect(px + 6, top, 1, 1);
    g.fillRect(px + 2, top + 7, 2, 1);

    // grass blades along the hill (animated each frame)
    blades = [];
    for (let x = 0; x < W; x++) {
      if (hillTop[x] >= H - 1 || r() < 0.35) continue;
      if (x >= px - 2 && x <= px + PW + 1) continue; // keep the silhouette clean
      if (r() < 0.3) continue;
      blades.push({ x, y: hillTop[x], h: 1 + Math.floor(r() * r() * 4), phase: r() * 6.28 });
    }
  }

  function buildBloom() {
    const S = 48;
    bloom = makeCanvas(S, S);
    const g = bloom.getContext('2d');
    const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    grd.addColorStop(0, 'rgba(200,250,255,0.9)');
    grd.addColorStop(0.12, css(C.cyan, 0.55));
    grd.addColorStop(0.35, css(C.teal, 0.18));
    grd.addColorStop(0.65, css(C.violet, 0.08));
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, S, S);
  }

  // ---------- comet ----------
  const ION = [[0, C.lav], [0.06, C.cyan], [0.45, C.teal], [1, C.violet]];
  const DUST = [[0, C.cyan], [0.2, C.teal], [0.48, C.pink], [0.78, C.violet], [1, C.indigo]];
  const LUT_N = 96;
  const makeLUT = (stops) => {
    const lut = new Float32Array(LUT_N * 3);
    for (let i = 0; i < LUT_N; i++) lut.set(gradient(stops, i / (LUT_N - 1)), i * 3);
    return lut;
  };
  const ionLUT = makeLUT(ION), dustLUT = makeLUT(DUST);

  const comet = { x: 0, y: 0, dx: 0, dy: 0, L: 120 };
  function cometAt(time) {
    const L = Math.max(110, W * 0.5);
    let dx = -1, dy = 0.31;
    const m = Math.hypot(dx, dy); dx /= m; dy /= m;
    const sx = W + 14, sy = H * 0.03;
    const ex = -14 - L * Math.abs(dx); // head end point: far enough that the tail is gone too
    const D = (sx - ex) / Math.abs(dx);
    const u = (((time / COMET_PERIOD) % 1) + 1) % 1;
    comet.x = sx + dx * D * u; comet.y = sy + dy * D * u;
    comet.dx = dx; comet.dy = dy; comet.L = L;
  }

  function drawTail(time) {
    const { x: hx, y: hy, dx, dy, L } = comet;
    const nx = -dy, ny = dx; // perpendicular, pointing up-left
    const curve = L * 0.12;
    const Ld = L * 0.78;
    // bounding box of everything the tail can touch
    const tx = hx - dx * L, ty = hy - dy * L;
    const pad = 16;
    const bx = Math.max(0, Math.floor(Math.min(hx, tx, tx + nx * curve) - pad));
    const by = Math.max(0, Math.floor(Math.min(hy, ty, ty + ny * curve) - pad));
    const ex = Math.min(W, Math.ceil(Math.max(hx, tx) + pad));
    const ey = Math.min(H, Math.ceil(Math.max(hy, ty) + pad));
    if (ex <= bx || ey <= by) return;

    const data = tailImg.data;
    const shift = Math.sin(time * 0.35) * 0.08; // slow colour drift along the tail
    for (let py = by; py < ey; py++) {
      const ry = py - hy;
      let i = (py * W + bx) * 4;
      for (let px = bx; px < ex; px++, i += 4) {
        const rx = px - hx;
        const along = -(rx * dx + ry * dy);
        let r = 0, g = 0, b = 0;
        if (along > -4 && along < L) {
          const across = rx * nx + ry * ny;
          const t = Math.max(0, along) / L;
          const front = along < 0 ? 1 + along / 4 : 1;
          const dith = BAYER[(py & 3) * 4 + (px & 3)];
          // ion tail: straight, narrow, cyan -> teal
          const wi = 0.9 + t * 4;
          let ai = 1 - Math.abs(across) / wi;
          if (ai > 0) {
            ai = ai * Math.pow(1 - t, 1.15) * front * (0.82 + 0.18 * Math.sin(along * 0.45 - time * 6));
            ai = Math.floor(ai * 7 + dith + 0.5) / 7;
            if (ai > 0) {
              const k = clamp(Math.round((t + shift) * (LUT_N - 1)), 0, LUT_N - 1) * 3;
              r += ionLUT[k] * ai; g += ionLUT[k + 1] * ai; b += ionLUT[k + 2] * ai;
            }
          }
          // dust tail: wider, curving, teal -> pink -> violet
          if (along < Ld) {
            const td = Math.max(0, along) / Ld;
            const off = Math.pow(td, 1.7) * curve;
            const wd = 1.4 + td * 13;
            let ad = 1 - Math.abs(across - off) / wd;
            if (ad > 0) {
              ad = Math.pow(ad, 1.3) * Math.pow(1 - td, 1.05) * front * 0.75 *
                (0.8 + 0.2 * Math.sin(along * 0.3 - time * 4 + across * 0.6));
              ad = Math.floor(ad * 6 + dith + 0.5) / 6;
              if (ad > 0) {
                const k = clamp(Math.round((td - shift) * (LUT_N - 1)), 0, LUT_N - 1) * 3;
                r += dustLUT[k] * ad; g += dustLUT[k + 1] * ad; b += dustLUT[k + 2] * ad;
              }
            }
          }
        }
        data[i] = r; data[i + 1] = g; data[i + 2] = b;
        data[i + 3] = r + g + b > 0 ? 255 : 0;
      }
    }
    tailCtx.putImageData(tailImg, 0, 0, bx, by, ex - bx, ey - by);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(tailCanvas, bx, by, ex - bx, ey - by, bx, by, ex - bx, ey - by);
    ctx.globalCompositeOperation = 'source-over';
  }

  // sparkles shed by the comet head
  const PARTICLES = 90;
  const parts = Array.from({ length: PARTICLES }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, c: 0 }));
  const PART_STYLES = [css(C.cyan), css(C.pink), css(C.lav), css(C.teal)];
  let partCursor = 0;

  function drawHead(time, dt) {
    const { x, y, dx, dy } = comet;
    const pulse = 0.85 + 0.15 * Math.sin(time * 3.1);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.9 * pulse;
    const s = 44 + Math.sin(time * 2.3) * 3;
    ctx.drawImage(bloom, Math.round(x - s / 2), Math.round(y - s / 2), Math.round(s), Math.round(s));
    ctx.globalAlpha = 0.35;
    ctx.drawImage(bloom, Math.round(x - 40), Math.round(y - 40), 80, 80);

    // sparkles
    const spawn = reduced ? 0.4 : 1.5;
    for (let n = Math.floor(spawn + Math.random()); n > 0; n--) {
      const p = parts[partCursor = (partCursor + 1) % PARTICLES];
      const sp = 6 + Math.random() * 14, jitter = (Math.random() - 0.5) * 0.9;
      p.x = x; p.y = y;
      p.vx = (-dx + -dy * jitter) * sp; p.vy = (-dy + dx * jitter) * sp;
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

    // head core, with a faint chromatic fringe
    const hx = Math.floor(x), hy = Math.floor(y);
    ctx.globalAlpha = 0.35; ctx.fillStyle = PART_STYLES[1]; ctx.fillRect(hx - 2, hy, 1, 1);
    ctx.fillStyle = PART_STYLES[0]; ctx.fillRect(hx + 2, hy, 1, 1);
    ctx.globalAlpha = 0.8; ctx.fillStyle = PART_STYLES[0];
    ctx.fillRect(hx - 1, hy, 3, 1); ctx.fillRect(hx, hy - 1, 1, 3);
    ctx.globalAlpha = 1; ctx.fillStyle = '#ffffff'; ctx.fillRect(hx, hy, 1, 1);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- shooting stars ----------
  const shooters = Array.from({ length: 3 }, () => ({ life: 0 }));
  let nextShooter = 2.5;
  function updateShooters(dt) {
    nextShooter -= dt;
    if (nextShooter <= 0) {
      nextShooter = reduced ? 14 + Math.random() * 18 : 3.5 + Math.random() * 7;
      const s = shooters.find((q) => q.life <= 0);
      if (s) {
        const left = Math.random() < 0.7; // mostly fall toward the left, like the comet
        s.x = W * (0.25 + Math.random() * 0.7); s.y = H * (0.03 + Math.random() * 0.35);
        const sp = 140 + Math.random() * 80;
        const a = (left ? Math.PI - 0.45 : 0.45) + (Math.random() - 0.5) * 0.3;
        s.vx = Math.cos(a) * sp; s.vy = Math.sin(a) * sp;
        s.max = s.life = 0.45 + Math.random() * 0.35;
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
      for (let i = 0; i < 12; i++) {
        ctx.globalAlpha = fade * (1 - i / 12) * 0.9;
        ctx.fillStyle = i < 2 ? '#ffffff' : i < 6 ? PART_STYLES[0] : PART_STYLES[1];
        ctx.fillRect(Math.floor(s.x - ux * i), Math.floor(s.y - uy * i), 1, 1);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- per-frame drawing ----------
  function drawStars(time) {
    let style = -1;
    for (const s of stars) {
      if (s.tint !== style) { style = s.tint; ctx.fillStyle = stars.tintStyles[style]; }
      const tw = 0.55 + 0.45 * Math.sin(time * s.speed + s.phase);
      const a = s.base * tw;
      if (s.bright) {
        ctx.globalAlpha = Math.min(1, a + 0.2);
        ctx.fillRect(s.x, s.y, 1, 1);
        if (tw > 0.35) {
          ctx.globalAlpha = a * 0.45;
          ctx.fillRect(s.x, s.y - 1, 1, 1); ctx.fillRect(s.x, s.y + 1, 1, 1);
          ctx.fillStyle = PART_STYLES[1]; ctx.fillRect(s.x - 1, s.y, 1, 1); // fringe
          ctx.fillStyle = PART_STYLES[0]; ctx.fillRect(s.x + 1, s.y, 1, 1);
          ctx.fillStyle = stars.tintStyles[style];
        }
      } else {
        ctx.globalAlpha = a;
        ctx.fillRect(s.x, s.y, 1, 1);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawClouds(time, layer) {
    for (const c of clouds) {
      if (c.layer !== layer) continue;
      const span = W + c.w;
      const x = Math.floor((((c.x0 - time * c.speed) % span) + span) % span) - c.w;
      ctx.drawImage(c.base, x, c.y);
      // brighten as the comet passes near
      const d = Math.hypot(x + c.w / 2 - comet.x, c.y + c.h / 2 - comet.y);
      const glow = Math.pow(clamp(1 - d / (55 + c.w * 0.6), 0, 1), 1.6);
      if (glow > 0.02) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = glow * 0.75;
        ctx.drawImage(c.lit, x, c.y);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
    }
  }

  const BLADE_STYLE = css(hex('#070920'));
  function drawGrass(time) {
    ctx.fillStyle = BLADE_STYLE;
    for (const b of blades) {
      const sway = Math.sin(time * 1.4 + b.x * 0.22 + b.phase * 0.3) * 1.3;
      for (let j = 1; j <= b.h; j++) {
        ctx.fillRect(b.x + Math.round((sway * j) / 4), b.y - j, 1, 1);
      }
    }
  }

  let simTime = params.has('t') ? parseFloat(params.get('t')) || 0 : COMET_PERIOD * 0.26;

  function render() {
    const t = simTime;
    cometAt(t);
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
  const interval = () => 1000 / (reduced ? 20 : 30);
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
    W = clamp(Math.round((H * innerWidth) / Math.max(1, innerHeight)), 200, 760);
    canvas.width = W; canvas.height = H;
    ctx.imageSmoothingEnabled = false;
    horizonY = Math.round(H * 0.84);
    buildSky(); buildStars(); buildClouds(); buildGround(); buildBloom();
    tailCanvas = makeCanvas(W, H);
    tailCtx = tailCanvas.getContext('2d');
    tailImg = tailCtx.createImageData(W, H);
    currentDt = 0;
    render();
  }

  let resizeTimer = 0;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(setup, 120);
  });
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  motionQuery.addEventListener('change', (e) => { reduced = e.matches; });

  setup();
  if (!document.hidden) start();
})();

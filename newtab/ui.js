// Clock, search, shortcuts and the hide toggle. Settings live in chrome.storage.local.
'use strict';

(() => {
  const $ = (id) => document.getElementById(id);

  // ---------- storage (falls back to localStorage when opened as a plain file) ----------
  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  const store = {
    async get(keys) {
      if (hasChrome) return chrome.storage.local.get(keys);
      const out = {};
      for (const k of keys) {
        try { const v = localStorage.getItem(k); if (v !== null) out[k] = JSON.parse(v); } catch { /* ignore */ }
      }
      return out;
    },
    async set(obj) {
      if (hasChrome) return chrome.storage.local.set(obj);
      for (const [k, v] of Object.entries(obj)) {
        try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ }
      }
    },
  };

  // ---------- clock ----------
  const clockCanvas = $('clock'), dateCanvas = $('date');
  const LAV = '#E6E0FF', LAV_CYAN = '#B9EDF7';
  const hour12 = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 === true;
  let lastClock = '';

  function paintText(cv, text, size, suffix) {
    const gap = 1;
    let w = PixelFont.measure(text, gap) * size;
    if (suffix) w += 2 + PixelFont.measure(suffix, gap);
    const h = PixelFont.HEIGHT * size;
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, LAV); grad.addColorStop(0.55, LAV); grad.addColorStop(1, LAV_CYAN);
    g.fillStyle = grad;
    const end = PixelFont.draw(g, text, 0, 0, size, gap);
    if (suffix) PixelFont.draw(g, suffix, end - size + 2, h - PixelFont.HEIGHT, 1, gap);
    // keep the on-screen size proportional to the font, whatever the text length
    cv.style.aspectRatio = `${w} / ${h}`;
  }

  function updateClock() {
    const now = new Date();
    let h = now.getHours();
    const m = String(now.getMinutes()).padStart(2, '0');
    let suffix = '';
    if (hour12) { suffix = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; }
    const time = `${hour12 ? h : String(h).padStart(2, '0')}:${m}`;
    const date = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase();
    const key = time + suffix + date;
    if (key === lastClock) return;
    lastClock = key;
    paintText(clockCanvas, time, 2, suffix);
    paintText(dateCanvas, date, 1);
    clockCanvas.setAttribute('aria-label', `${time} ${suffix}`.trim());
    dateCanvas.setAttribute('aria-label', date);
  }
  updateClock();
  setInterval(updateClock, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) updateClock(); });

  // ---------- search ----------
  $('search').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('q').value.trim();
    if (q) location.href = 'https://search.brave.com/search?q=' + encodeURIComponent(q);
  });

  // ---------- shortcuts ----------
  const MAX = 8;
  const DEFAULTS = [
    { name: 'GitHub', url: 'https://github.com/' },
    { name: 'YouTube', url: 'https://www.youtube.com/' },
    { name: 'Wikipedia', url: 'https://en.wikipedia.org/' },
    { name: 'Reddit', url: 'https://www.reddit.com/' },
  ];
  const TILE_COLORS = ['#5FE3F0', '#3FC9B0', '#F28AD0', '#E6E0FF', '#A58BF0', '#E07BBE'];
  let shortcuts = [];
  let editing = -1;

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
  }
  function colorFor(str) {
    let h = 0;
    for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return TILE_COLORS[h % TILE_COLORS.length];
  }

  function renderShortcuts() {
    const nav = $('shortcuts');
    nav.textContent = '';
    shortcuts.forEach((s, i) => {
      const wrap = document.createElement('div');
      wrap.className = 'tile-wrap';
      const a = document.createElement('a');
      a.className = 'tile';
      a.href = s.url;
      a.title = `${s.name}\n${s.url}`;
      const mono = document.createElement('span');
      mono.className = 'mono';
      mono.textContent = (s.name.trim()[0] || hostOf(s.url)[0] || '?').toUpperCase();
      mono.style.setProperty('--c', colorFor(hostOf(s.url)));
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = s.name;
      a.append(mono, label);
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'edit';
      edit.title = `Edit ${s.name}`;
      edit.setAttribute('aria-label', `Edit shortcut ${s.name}`);
      edit.textContent = '⋯';
      edit.addEventListener('click', () => openEditor(i));
      wrap.append(a, edit);
      nav.append(wrap);
    });
    if (shortcuts.length < MAX) {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'tile add';
      add.title = 'Add shortcut';
      add.setAttribute('aria-label', 'Add shortcut');
      const mono = document.createElement('span');
      mono.className = 'mono';
      mono.textContent = '+';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = 'Add';
      add.append(mono, label);
      add.addEventListener('click', () => openEditor(-1));
      nav.append(add);
    }
  }

  const dialog = $('editor');
  function openEditor(i) {
    editing = i;
    const s = shortcuts[i];
    $('editor-title').textContent = s ? 'Edit shortcut' : 'Add shortcut';
    $('ed-name').value = s ? s.name : '';
    $('ed-url').value = s ? s.url : '';
    $('ed-error').textContent = '';
    $('ed-remove').hidden = !s;
    dialog.showModal();
    $(s ? 'ed-url' : 'ed-name').focus();
  }

  function normaliseUrl(raw) {
    let v = raw.trim();
    if (!v) return null;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) v = 'https://' + v;
    try {
      const u = new URL(v);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      if (!u.hostname) return null;
      return u.href;
    } catch { return null; }
  }

  $('editor-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = normaliseUrl($('ed-url').value);
    if (!url) { $('ed-error').textContent = 'Please enter a web address (http or https).'; return; }
    const name = $('ed-name').value.trim() || hostOf(url);
    const entry = { name: name.slice(0, 24), url };
    if (editing >= 0) shortcuts[editing] = entry;
    else if (shortcuts.length < MAX) shortcuts.push(entry);
    store.set({ shortcuts });
    renderShortcuts();
    dialog.close();
  });
  $('ed-cancel').addEventListener('click', () => dialog.close());
  $('ed-remove').addEventListener('click', () => {
    if (editing >= 0) shortcuts.splice(editing, 1);
    store.set({ shortcuts });
    renderShortcuts();
    dialog.close();
  });
  // click on the backdrop closes the editor
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

  // ---------- hide / show all UI ----------
  let hidden = false;
  function applyHidden() {
    document.body.classList.toggle('ui-hidden', hidden);
    const btn = $('toggle-ui');
    btn.title = hidden ? 'Show the clock, search and shortcuts (H)' : 'Hide everything, wallpaper only (H)';
    btn.setAttribute('aria-pressed', String(hidden));
    if (hidden && document.activeElement && $('ui').contains(document.activeElement)) document.activeElement.blur();
  }
  function toggleHidden() {
    hidden = !hidden;
    applyHidden();
    store.set({ uiHidden: hidden });
  }
  $('toggle-ui').addEventListener('click', toggleHidden);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'h' && e.key !== 'H') return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const t = e.target;
    if (dialog.open) return;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    toggleHidden();
  });

  // ---------- boot ----------
  store.get(['shortcuts', 'uiHidden']).then((saved) => {
    shortcuts = Array.isArray(saved.shortcuts) ? saved.shortcuts.filter((s) => s && normaliseUrl(s.url)).slice(0, MAX) : DEFAULTS.slice();
    hidden = saved.uiHidden === true;
    applyHidden();
    renderShortcuts();
  }).catch(() => {
    shortcuts = DEFAULTS.slice();
    renderShortcuts();
  }).finally(() => {
    requestAnimationFrame(() => $('ui').classList.add('ready'));
  });
})();

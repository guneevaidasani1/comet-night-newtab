# Comet Night: New Tab + Theme

A cozy, animated **anime-style night sky** for your new tab page, plus a matching browser theme.
Works in **Brave** and **Google Chrome** (and other Chromium browsers).

![Comet Night new tab, animated](docs/preview.gif)

A big comet glides slowly across a starry sky with a faint Milky Way. Its wide prismatic tail shifts through cyan, blue, pink and violet. Shooting stars streak past, and big billowing clouds with pink undersides drift by and light up as the comet passes. On a dark hilltop, someone sits and watches it all.

Everything is drawn live in code. There are no image files and nothing is downloaded from the internet.

## What's included

| Folder | What it does |
| --- | --- |
| `newtab/` | Replaces your new tab page with the animated sky. It also has a clock and date, a search bar (uses Brave Search) and up to 8 shortcuts you can edit. |
| `theme/` | Colors the tab bar, toolbar and address bar to match: deep navy, indigo, and comet-cyan icons. The tab strip has a faint starfield and a comet streak. |

You can install either one or both.

### Wallpaper-only mode

Press **H** (or click the small eye button in the bottom-right corner) to hide the clock, search and shortcuts. Only the animated sky stays. Press **H** again to bring them back. Your choice is remembered.

![Wallpaper-only mode](docs/wallpaper.png)

### Shortcuts

Click **+ Add** to add a website. Hover over a tile and click **⋯** to rename it or remove it. You can have up to 8.

## Install (2 minutes, no coding needed)

1. Go to the [**Releases page**](https://github.com/guneevaidasani1/comet-night-newtab/releases/latest) and download **`newtab.zip`** and **`theme.zip`**. Unzip them. You'll get a `newtab` folder and a `theme` folder.
2. Open **`brave://extensions`** (in Brave) or **`chrome://extensions`** (in Chrome). Type it into the address bar and press Enter.
3. Turn on **Developer mode** with the switch in the top-right corner.
4. Click **Load unpacked** and choose the **`newtab`** folder. Then click **Load unpacked** again and choose the **`theme`** folder.
5. Open a new tab. If Brave or Chrome asks whether to keep the change, click **Keep**.

> **Tip:** Keep the unzipped folders somewhere permanent, such as your Documents folder. The browser loads the extension from that folder, so deleting or moving it removes the extension.

**To remove it:** open the extensions page and click **Remove** on "Comet Night New Tab". To remove the theme, go to Settings → Appearance → **Reset to default**.

## Nice details

- **Hand-painted look, all code:** the sky is drawn at about 40% of your screen's resolution and scaled up, which keeps a soft, slightly retro texture. Faint CRT scanlines add to it.
- **Light on your computer:** the animation runs at 20 frames per second and stops completely when the tab isn't visible. The scene's own memory is only a few MB, and the clouds are built in small steps so a new tab opens instantly.
- **Reduced motion:** if your system has "reduce motion" turned on, everything moves at a slower, calmer pace.
- **Private:** the page makes no network requests and has no analytics. Shortcuts and settings are stored only in your browser (`chrome.storage.local`). The search bar sends your search to Brave Search only when you press Enter.

## For developers

```
newtab/                 Manifest V3 new tab override
  index.html            markup only (no inline scripts, MV3 CSP-friendly)
  scene.js              the procedural sky renderer (canvas)
  ui.js                 clock, search, shortcuts, hide toggle, storage
theme/                  static Chrome theme (manifest "theme" key)
scripts/
  generate-assets.mjs   draws every PNG (theme frame + icons) with a tiny built-in PNG encoder
  package.py            builds dist/newtab.zip and dist/theme.zip
docs/                   README media
```

```sh
node scripts/generate-assets.mjs   # regenerate the PNGs (Node 18+)
python scripts/package.py          # build the release zips into dist/
```

To preview a specific moment of the comet's 48-second loop, open the page with `?t=<seconds>`, for example `chrome-extension://<id>/index.html?t=20`.

### Palette

| | | |
| --- | --- | --- |
| Sky deep navy `#0B1030` | Sky indigo `#1C1F5E` | Violet `#5B3FA8` |
| Comet cyan `#5FE3F0` | Comet teal `#3FC9B0` | Comet pink `#F28AD0` |
| Horizon magenta `#C9579E` | Lavender-white `#E6E0FF` | |

## License

[MIT](LICENSE). All artwork is original and generated procedurally.

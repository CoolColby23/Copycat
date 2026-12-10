# Copycat brand kit

> Copy and paste, back where it belongs.

Copycat is a Chrome extension that restores copy, paste, text selection and
right‑click on websites that block them. This folder is the single source of
truth for how Copycat looks, sounds and behaves in its UI.

Open [`index.html`](index.html) in a browser for the visual brand board.

---

## 1. Positioning

**For** students, writers, researchers, support agents and anyone who fills in
forms on the web,
**who** keep hitting pages that disable selecting, copying or pasting,
**Copycat** is a one‑click Chrome extension
**that** quietly puts those basics back,
**unlike** bookmarklets, devtools tricks or bloated "unlocker" suites,
**because** it is small, local‑only, per‑site and easy to switch off.

**Promise:** Your clipboard, your call.

**Pillars**

| Pillar | What it means in product |
| --- | --- |
| **Simple** | One toggle per site. No accounts, no setup, no settings maze. |
| **Respectful** | Runs locally. Collects nothing. Can be switched off for each site. |
| **Friendly** | A small cat, plain words, a little warmth. Never smug or "hacker". |

**What we are not:** a piracy tool, a paywall bypass, or a way to cheat on
exams. Our copy never claims Copycat defeats DRM, paywalls or security. We talk
about *restoring normal browser behaviour*.

---

## 2. Voice and tone

Copycat sounds like a helpful friend who happens to be good with computers:
short, plain, a bit playful, never snarky.

| Do | Don't |
| --- | --- |
| "Copy and paste are back on this site." | "Restrictions successfully circumvented." |
| "Turned off for docs.example.com." | "Copycat has been deactivated for the current domain." |
| "This page fought back. Try reloading." | "Fatal error: injection failed." |
| Use "you" and "this site". | Use "user", "domain", "DOM", "inject". |
| One cat pun per screen, max. | Puns in every string, error messages, or legal text. |

**Rules of thumb**

- Sentence case everywhere ("Turn on for this site", not "Turn On For This Site").
- Lead with the verb. Buttons are 1–3 words.
- Name things the way people do: *copy, paste, select, right‑click*.
- Status messages are present tense and calm: "On", "Off", "Paused".
- Errors say what happened and what to do next, in that order.
- Cat flavour lives in empty states, success moments and the store listing,
  never in errors or privacy copy.

---

## 3. Logo

The mark is the universal "copy" icon: two overlapping pages. The back page is
a **clipboard**; the front page has grown **ears**. It is literally a copy cat.

| File | Use |
| --- | --- |
| `logo/copycat-lockup.svg` | Primary logo on light backgrounds |
| `logo/copycat-lockup-reversed.svg` | Primary logo on Ink / dark backgrounds |
| `logo/copycat-mark.svg` | Mark only, light backgrounds |
| `logo/copycat-mark-reversed.svg` | Mark only, dark backgrounds |
| `logo/copycat-mark-mono.svg` | Single‑colour Ink (print, stamps, embossing) |
| `logo/copycat-wordmark.svg` / `-reversed.svg` | Wordmark only |

The wordmark is custom monoline lowercase drawn as SVG paths (no font
dependency). "copy" sits in Ink, "cat" in Tabby. It's always lowercase in the
logo. In running text the name is written **Copycat** (one word, capital C;
never CopyCat, Copy Cat or COPYCAT).

**Clear space:** keep at least the height of the cat's ear (≈ ¼ of the mark
height) clear on all sides.
**Minimum size:** lockup 96 px wide on screen; mark 20 px. Below 20 px use the
pixel‑fitted app icon (`icons/icon-16.svg`).

**Don't:** recolour the cat anything but Tabby (or Ink in mono), rotate, add
outlines, drop shadows or gradients, swap the order of the pages, put the
two‑tone wordmark on Tabby, or set the name in another typeface as a logo.

---

## 4. Colour

Warm, a little retro, built around an orange tabby on cream paper with deep
Ink linework. Orange is a *fill* colour; text uses Ink, or Tabby 700 when it
has to be orange.

### Core

| Token | Hex | Role |
| --- | --- | --- |
| `--cc-ink-900` | `#1E1B2E` | Primary text, icon tile, outlines |
| `--cc-tabby-500` | `#FF7A45` | Brand fill: the cat, toggles, primary buttons |
| `--cc-cream-50` | `#FFF8F0` | Light background, "paper" |

### Extended

| Token | Hex | Role |
| --- | --- | --- |
| `--cc-ink-950` | `#16131F` | Dark‑mode background |
| `--cc-ink-800` | `#2C2840` | Dark sunken surface |
| `--cc-ink-700` | `#3E3955` | Dark borders |
| `--cc-ink-500` | `#5E5873` | Muted text on light |
| `--cc-ink-350` | `#8A84A0` | Toggle track off, non‑text UI |
| `--cc-ink-300` | `#A8A2BC` | Muted text on dark, "off" icon cat |
| `--cc-tabby-300` | `#FF9566` | Hover on accent; orange text on dark |
| `--cc-tabby-600` | `#E85D2A` | Large graphics, wordmark "cat" on light |
| `--cc-tabby-700` | `#B5401A` | Orange text / links on light |
| `--cc-tabby-100` | `#FFE3D4` | Soft accent wash (badges, selected rows) |
| `--cc-cream-100` | `#FBEBDD` | Sunken light surface |
| `--cc-cream-200` | `#F3DCC8` | Light borders |
| `--cc-butter-400` | `#FFC94A` | "Copied!" flash, highlight |
| `--cc-mint-600` / `-300` | `#11805B` / `#4FD1A1` | Success / "On" (light / dark) |
| `--cc-berry-600` / `-300` | `#C0304B` / `#FF8597` | Error (light / dark) |

### Verified contrast (WCAG 2.2)

| Foreground on background | Ratio | Passes |
| --- | --- | --- |
| Ink 900 on Cream 50 | 15.9 : 1 | AAA text |
| Ink 500 on Cream 50 | 6.4 : 1 | AA text |
| Ink 900 on Tabby 500 (button label) | 6.5 : 1 | AA text |
| Tabby 700 on Cream 50 / White | 5.4 / 5.7 : 1 | AA text |
| Tabby 700 on Tabby 100 | 4.6 : 1 | AA text |
| Mint 600 on Cream 50 | 4.7 : 1 | AA text |
| Berry 600 on Cream 50 | 5.3 : 1 | AA text |
| Ink 900 on Butter 400 | 11.0 : 1 | AAA text |
| Dark text `#F2EDF7` on Ink 900 | 14.6 : 1 | AAA text |
| Ink 300 on Ink 950 (dark muted) | 7.5 : 1 | AAA text |
| Tabby 300 on Ink 950 | 8.5 : 1 | AAA text |
| Mint 300 on Ink 950 | 9.6 : 1 | AAA text |
| Ink 350 track on Cream 50 / Ink 900 | 3.4 / 4.7 : 1 | AA non‑text |
| Tabby 500 on Ink 900 (icon) | 6.5 : 1 | AA non‑text |

**Never:** white or cream text on Tabby 500 (2.5 : 1); Tabby 500 or 600 for
body text on light backgrounds.

---

## 5. Typography

No web fonts are bundled or fetched. Copycat uses the platform's own rounded
and UI faces, which keeps the extension tiny and native‑feeling.

| Role | Token | Stack | Use |
| --- | --- | --- | --- |
| Display | `--cc-font-display` | `ui-rounded`, SF Pro Rounded, Nunito, Quicksand, Segoe UI Variable Display, system‑ui | Popup title, big status, headings. Bold 700–800, tracking −0.02em. |
| Body | `--cc-font-body` | `system-ui`, Segoe UI, Roboto, Helvetica Neue, Arial | Everything else. 400 / 500 / 700. |
| Mono | `--cc-font-mono` | `ui-monospace`, SF Mono, Cascadia Code, Menlo, Consolas | Hostnames, keyboard shortcuts. |

Note: `ui-rounded` currently resolves only in Safari. In Chrome (where the popup
runs) the display stack falls through to the system UI face at bold weight, which
is intended: the rounded personality comes from the custom wordmark and mark, not
from a bundled font.

**Scale (rem at 16px):** 11 · 13 · 15 · 18 · 24 · 36 · 56 px.
Popup body is 13 px, leading 1.45; popup title 18 px display bold.
Eyebrow labels: 11 px, 700, uppercase, tracking 0.08em, `--cc-text-muted`.

---

## 6. Extension icons

| File | Size | Notes |
| --- | --- | --- |
| `icons/icon-16.png` | 16 | Rendered from pixel‑fitted `icon-16.svg` (no clip/nose) |
| `icons/icon-32.png` | 32 | From `icon.svg` (full‑bleed tile) |
| `icons/icon-48.png` | 48 | From `icon.svg`; chrome://extensions |
| `icons/icon-128.png` | 128 | From `icon-store.svg`: 96 px art + 16 px transparent padding (Chrome Web Store spec) |
| `icons/icon-off-{16,32,48,128}.png` | — | Desaturated "off" state for `chrome.action.setIcon` on sites where Copycat is disabled |

The Ink tile keeps the icon legible on both light and dark Chrome toolbars.

Re‑render after editing any SVG:

```sh
brand/scripts/render-icons.sh   # uses headless Google Chrome, no other deps
```

Suggested `manifest.json` wiring (paths relative to the extension root; copy
or reference the PNGs as your build prefers):

```json
"icons": {
  "16": "brand/icons/icon-16.png",
  "32": "brand/icons/icon-32.png",
  "48": "brand/icons/icon-48.png",
  "128": "brand/icons/icon-128.png"
},
"action": {
  "default_icon": {
    "16": "brand/icons/icon-16.png",
    "32": "brand/icons/icon-32.png"
  },
  "default_title": "Copycat",
  "default_popup": "popup.html"
}
```

Toggle state:
`chrome.action.setIcon({ tabId, path: { 16: "brand/icons/icon-off-16.png", 32: "brand/icons/icon-off-32.png" } })`.

**Badge:** if you use one, keep it to "ON" or nothing. `setBadgeBackgroundColor`
`#FF7A45`, `setBadgeTextColor` `#1E1B2E`.

---

## 7. Popup design guidance

Link the tokens: `<link rel="stylesheet" href="brand/tokens.css">` (or copy the
file) and use semantic tokens only (`--cc-bg`, `--cc-text`, `--cc-accent`, …).
Dark mode then works automatically.

**Frame**
- Width `--cc-popup-width` (340 px); height fits content, aim ≤ 420 px.
- Background `--cc-bg`; padding `--cc-popup-padding` (16 px); 4 px spacing grid.
- System body font at 13 px.

**Layout, top to bottom**

1. **Header** (44 px): mark at 24 px + "Copycat" in display bold 18 px. Right
   side: an icon button for settings (optional).
2. **Site card** (`--cc-surface`, radius `--cc-radius-lg`, 1 px `--cc-border`):
   - Eyebrow "THIS SITE", then the hostname in mono 13 px, truncated with an
     ellipsis in the middle if long.
   - Big row: status label ("On" / "Off", display 700, 15 px) and a **toggle**
     on the right.
   - Helper line under it in `--cc-text-muted`.
3. **What's unlocked** (only when on): a compact checklist of *Copy, Paste,
   Select text, Right‑click* with mint check icons. Optional per‑item toggles
   live in an "Advanced" disclosure, collapsed by default.
4. **Footer**: muted 11 px line, "Runs locally. Nothing leaves
   your browser." and a text link "Options".

**Toggle**
- 44×26 px track, radius pill, 20 px thumb.
- Off: track `--cc-toggle-off`, thumb white.
- On: track `--cc-accent` with a 1.5 px `--cc-ink-900` inset outline in light
  mode, thumb `--cc-surface`; animate with `--cc-ease-spring`,
  `--cc-duration-base`.
- Must be a real `<button role="switch" aria-checked>` or checkbox, with a
  visible label.

**Buttons**
- Primary: `--cc-accent` fill, `--cc-on-accent` text, 700 weight, radius
  `--cc-radius-md`, 36 px tall, `--cc-shadow-pop` (sticker offset). Pressed:
  translateY(2px) and shadow shrinks.
- Secondary: transparent, 1.5 px `--cc-border-strong`, `--cc-text`.
- Minimum hit target 32 px.

**Focus:** 2 px solid `--cc-focus-ring` outline, 2 px offset, on every
interactive element (`:focus-visible`). Never remove outlines.

**Motion:** small and springy: thumb slide, a 360 ms "Copied!" pill in
Butter. Respect `prefers-reduced-motion` (tokens already zero durations).

**States**
- *Unsupported page* (chrome://, Web Store, PDF viewer): toggle disabled, muted
  copy explaining why. No error colour; it isn't the user's fault.
- *Needs reload*: inline notice with a "Reload page" primary button.

---

## 8. Product copy

### Popup

| Slot | Copy |
| --- | --- |
| Title | Copycat |
| Eyebrow | This site |
| Status on | On |
| Status off | Off |
| Helper (on) | Copy, paste and select work normally here. |
| Helper (off) | This site's own rules apply. Turn on to copy freely. |
| Toggle label (a11y) | Copycat on this site |
| Checklist heading | Unlocked here |
| Checklist items | Copy · Paste · Select text · Right‑click |
| Advanced disclosure | Fine‑tune |
| Needs reload | Reload to finish turning Copycat on. |
| Reload button | Reload page |
| Unsupported | Chrome doesn't let extensions run on this page. |
| Footer | Runs locally. Nothing leaves your browser. |
| Footer link | Options |

### Toasts & micro‑copy

| Moment | Copy |
| --- | --- |
| Turned on | Purr‑fect. Copy and paste are back. |
| Turned off | Off for {site}. |
| Copy succeeded (optional in‑page pill) | Copied! |
| Generic error | That didn't work. Try reloading the page. |
| Empty site list (options) | No sites yet. Turn Copycat on from the toolbar when a page won't let you copy. |

### Chrome Web Store

- **Name:** Copycat — Copy & Paste Anywhere
- **Short description (≤132 chars):** Turn copy, paste, text selection and
  right‑click back on for sites that block them. One click, per site, private.
- **Long description opener:** Some websites stop you from selecting text,
  copying a paragraph or pasting into a form. Copycat puts those everyday
  browser basics back, with a remembered on/off switch per site. No accounts, no
  tracking, no fuss.
- **Feature bullets:**
  - Restore copy, paste, select and right‑click with one toggle
  - Per‑site: Copycat stays asleep everywhere else
  - 100% local: no data collected, no network requests
  - Light and dark mode, keyboard accessible

### Tagline bank

- Copy and paste, back where it belongs.
- Your clipboard, your call.
- Paste is purr‑mitted. *(playful, marketing only)*
- Select. Copy. Paste. Like normal.

---

## 9. Files

```
brand/
├── BRAND.md                  ← this guide
├── index.html                ← visual brand board (open locally, offline)
├── tokens.css                ← CSS custom properties, light + dark
├── logo/
│   ├── copycat-lockup.svg            copycat-lockup-reversed.svg
│   ├── copycat-mark.svg              copycat-mark-reversed.svg
│   ├── copycat-mark-mono.svg
│   └── copycat-wordmark.svg          copycat-wordmark-reversed.svg
├── icons/
│   ├── icon.svg              ← master tile (32/48)
│   ├── icon-16.svg           ← pixel‑fitted 16 px
│   ├── icon-store.svg        ← 128 canvas, 96 art + padding
│   ├── icon-off*.svg         ← "off" state sources
│   └── icon-{16,32,48,128}.png, icon-off-{16,32,48,128}.png
└── scripts/
    └── render-icons.sh       ← SVG → PNG via headless Chrome
```

## Implemented extension behavior

The shipped v1 starts enabled on regular HTTP/HTTPS sites. A remembered hostname toggle disables it per site; copy/select and paste switches apply globally. The board above illustrates the identity and suggested layouts; the shipped popup uses the same tokens with a 360 px layout and separate clipboard controls. Brand mockup Options links are illustrative.

# Copycat

A local-first browser extension for Chrome and Firefox that restores copy, cut, paste, text selection and right-click on websites that block them.

## Install in Chrome (Developer mode)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** in the upper-right corner.
3. Click **Load unpacked** and select this project's **extension** folder (not the project root).
4. Pin Copycat using Chrome's puzzle-piece Extensions menu.
5. Reload any website tabs that were already open before installing.

No build, account or API key is required. Keep the extension folder where it is; Chrome loads it from that location. The `key` in `manifest.json` pins the extension ID to `akhimlkbfgacgldleafodjpkfgidchnj`, so loading Copycat from a different folder keeps the same ID, and with it your settings and shortcuts. Another computer gets the same ID too, which lets settings follow you there once sync is on in both. (Remove `key` before uploading to the Chrome Web Store, which assigns its own.) After code changes, click the extension's reload icon in `chrome://extensions`, then reload your website tabs.

## Install in Firefox

Firefox 128 or newer. Firefox uses its own manifest, generated from the Chrome one by `scripts/firefox-manifest.cjs`; the code in `extension/` is shared.

- **To try it:** run `npm run firefox:run` (opens a fresh Firefox profile with Copycat loaded), or run `npm run release:build`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/Copycat-v<version>-firefox.zip`. Temporary add-ons are removed when Firefox restarts.
- **To install permanently,** Firefox needs a build signed by Mozilla. Create API keys at [addons.mozilla.org → Developer Hub → Manage API Keys](https://addons.mozilla.org/developers/addon/api/key/) and add them to the GitHub repository as the secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`. Each release is then signed as an *unlisted* add-on (not shown on the store, no review queue for listing) and the release gets a `.xpi` that installs with one click.

Differences in Firefox:

- **Type into page** can't use a debugger (Firefox has no `chrome.debugger`). The focused frame's content script inserts each step with `execCommand('insertText')`, which fires the same trusted `beforeinput`/`input` events as typing; in exact mode, code editors get text through their own API. No banner appears. Sites that listen for individual key presses may not react to it, and one-line fields skip line breaks instead of pressing Enter.
- Copy tools fall back to the background page's clipboard access when a page can't write to the clipboard.
- The add-on ID is set in `scripts/firefox-manifest.cjs`. Don't change it after the first signed release, or Firefox treats Copycat as a different add-on.

## What's new in v3

Firefox support, copying text from images and screen areas (read on your device), Copy as Markdown, plain-text paste, opt-in sync and update checks, and a picker shortcut that collects several blocks. Copycat now has a fixed extension ID: when updating an unpacked Chrome install from v2, **Export** your settings first and **Import** them afterwards. The full list is in [CHANGELOG.md](CHANGELOG.md).

## What's new in v2

- **Customization**: separate switches for copy & cut, text selection, right-click and paste. Set them for every site or only the current one (popup **Everywhere / This site**). Typing speed (5–100 characters/second, or instant), countdown (none, 3, 5 or 10 seconds), theme, and a full settings page (gear icon, or right-click the toolbar icon → Options).
- **Details**: the popup shows what Copycat shielded on the current page, which code editor it detected, where an inherited site rule comes from, and whether the tab needs a reload. The toolbar icon turns grey on sites where Copycat is off. Typing shows a progress bar and time remaining.
- **Connections**: paste adapters for CodeMirror 5 and Monaco alongside Ace. Domain rules now cover subdomains: a rule on `example.com` applies to `www.example.com` unless that hostname has its own rule. The popup gets live typing progress from the service worker instead of polling it.
- **Use**: Alt+Shift+K toggles the current site. Alt+Shift+C starts the text picker (hover or use the arrow keys, then click or press Enter; Shift+click collects several blocks into one copy). Cmd/Ctrl+Enter in the typing box starts a run. The popup shows a character count and an estimated duration. Settings export and import as JSON.
- **Faster**: typing is paced on a schedule, so the speed you choose is the speed you get. Each step needs one focus round-trip instead of two. At high speeds, characters are sent in batches. Plain keydowns take a fast path in the content script.

- **Copy tools**: right-click **Copy as plain text** removes formatting and zero-width characters and turns non-breaking spaces into ordinary ones; indentation and line breaks stay. **Copy text from here** copies the text under the cursor, even behind transparent overlays. **Pick text to copy…** (also a popup button) highlights blocks as you hover: click to copy, ↑/↓ to grow or shrink the block, ←/→ for the block before or after, Escape to cancel. When nothing else renders, it falls back to CSS-hidden and pseudo-element text.
- **More editors**: paste adapters for Ace, CodeMirror 5, CodeMirror 6 and Monaco.
- **Embedded frames**: typing works in same-origin and cross-origin iframes.
- **Autofill** (off by default): removes `autocomplete="off"` so Chrome and password managers can fill forms. Turning it off puts the attributes back.
- **Snippets**: save typing text in the popup and reuse it. Snippets live in `chrome.storage.session` (memory only), clear when Chrome closes, and can be turned off in settings.
- **Restrictions found**: the popup lists the copy, paste and right-click listeners the page registered, inline handlers, `user-select: none` styles and `autocomplete="off"` fields, alongside what Copycat shielded.
- **Lighter on pages**: the selection-override stylesheet is only added after a page actually makes text unselectable (checked when you press, drag or select-all). Pages that don't block selection never pay the style-recalculation cost. When it is added, it sits in a CSS cascade layer, so it also beats page `!important` rules.
- **Welcome page**: opens on install (and once when updating from v1) with setup steps and an explanation of the debugging banner.

Upgrading to version 3 from an earlier one: Chrome treats it as a new extension because of the fixed ID, so use **Export** in the old Copycat's settings before removing it, and **Import** in the new one. Version 1 had no Export, so note its switches and set them again.

## Use

Copycat starts enabled on regular HTTP/HTTPS websites. Click its toolbar icon to turn it off for the current hostname, or press **Alt+Shift+K**. Use **Everywhere** to change the defaults, or **This site** to give the current hostname its own copy, selection, right-click and paste settings. A • marks switches that the current site overrides. **Reset this site** removes those overrides. The settings page lists every site rule and lets you add rules for whole domains.

Use your normal shortcuts: Cmd+C / Cmd+V on Mac, Ctrl+C / Ctrl+V on Windows and Linux. Copycat steps in only when the browser itself has something to copy or paste: with no text selected, with no field to paste into, or with only an image on the clipboard, the page's own handling runs, so spreadsheets, whiteboards and screenshot uploads keep working. So does drag and drop that a page built itself. The **Right-click** switch is off by default, because few sites block the context menu and taking it over can interfere with sites that draw their own; turn it on for a site that blocks right-click (popup → **This site**), or everywhere. Changes apply to loaded pages automatically. Reload a page if its scripts already intercepted an interaction, or after installing or updating the extension. Embedded frames use their own hostname's rules; blank frames, which have none, use those of the page that made them.

### Copy tools

- **Copy as plain text** and **Copy as Markdown** (right-click a selection). Markdown keeps headings, bold and italic, links, images, nested and task lists, quotes, code blocks with their language, and tables. In the picker, press **M** to copy the highlighted blocks as Markdown.
- **Copy text from image** (right-click an image) and **Copy text from area…** (right-click anywhere, the popup's **Read area** button, or **Alt+Shift+O**, then drag over any part of the page, or place a box with the arrow keys, resize it with Shift and press Enter). Text is read on your device by a bundled copy of [Tesseract.js](https://github.com/naptha/tesseract.js) (English). Nothing is uploaded. Copycat reads an image's own pixels when the site allows it, and otherwise takes a screenshot of the visible tab and cuts out that area. Before reading, Copycat adds a margin around tight crops, puts see-through images on a backdrop that contrasts with their text, and tries again at a larger size when the first pass is unsure, keeping the better result. Columns are read one at a time, and specks of noise are dropped. The test suite reads 17 kinds of images in Chrome and Firefox: light-on-dark, low-contrast colors, gray on gray, 13px text, serif, italic and monospace fonts, gradients, noisy scans, two columns, transparent images, single words, bare numbers and small button labels. Accuracy still depends on the image: clear, horizontal printed text works best; handwriting doesn't, and in code the engine may read `*` as `x`. Images inside frames from other sites need **Copy text from area…**.
- **Plain-text paste** (switch, off by default, per site like the others): pasting into a rich editor inserts only the text. It uses the text from the paste you started, so Copycat still never reads the clipboard. Text boxes are plain already; code editors are left alone. Cmd/Ctrl+Shift+V does the same once, on any site, and Copycat keeps sites from blocking it.
- **Invisible selections**: some sites style highlighted text as transparent, so selecting seems to do nothing. When **Select text** is on and the page has such a rule, Copycat shows the selection in the normal highlight color. Pages without the trick are untouched. Rules in style sheets from other domains can't be inspected, so those cases aren't caught.

### Update checks

Off by default. Turn on **Check for updates** in settings and Copycat asks GitHub once a day for the newest release's version number; the popup then tells you when there's a new one. The request carries no cookies or settings (GitHub sees your IP address, as with any visit), and nothing installs by itself. **Check now** checks once, even with automatic checks off.

## Type into page

1. Open the destination website and click Copycat's toolbar icon.
2. Enter your text under **Type into page** (up to 20,000 characters) and pick a speed.
3. Click **Start** (or press Cmd/Ctrl+Enter). The popup closes. Click the destination text field before the countdown ends.
4. Keep that field focused. A `TYPE` toolbar badge shows while typing is running. Reopen the popup to see progress.
5. To stop, press **Escape**, press **Cmd+Shift+Y** (Mac) or **Ctrl+Shift+Y** (other systems), or click **Stop** in the popup. You can change shortcuts in `chrome://extensions/shortcuts` (Firefox: `about:addons` → gear icon → **Manage Extension Shortcuts**).

**Exact typing in code editors** is on by default. In Ace and Monaco, a run pauses auto-indent, auto-closing brackets and quotes, and (in Monaco) suggestion acceptance, then restores the editor's own options when it ends. In CodeMirror 5 and 6, text goes in through the editor's own API, bypassing Enter-indentation, closeBrackets and indent-on-input. Turn it off in settings if you want the editor to format as you type.

This mode uses Chrome DevTools Protocol input commands, not a clipboard paste. Chrome shows its debugging banner while typing. Your text is held in memory only. It is never saved to extension storage, exported or sent to a server. The popup clears it when a run starts; if the run fails or is stopped, Copycat keeps the text in memory for up to five minutes so the popup can offer to put it back. Switching tabs or navigating stops the run. Focus is checked before each step: if focus moves to another field, typing stops, though one step already in flight may finish. At speeds above 40 characters/second, a step can be several characters. Password fields and read-only inputs are excluded. A browser restart or service-worker restart cancels the run instead of resuming it.

Typing works in embedded frames. A focused cross-origin frame is reached through a frame debugging session, which is why Copycat requires Chrome 125 or newer. Some custom editors may still not work. Autocomplete or application-specific input handlers can still change the result, so check it before submitting anything. This mode does not hide changes from the website or its history.

## Scope and limitations

For ordinary text fields, Copycat stops page handlers from receiving clipboard, selection, right-click and clipboard-shortcut events while preserving browser default actions. In Ace, CodeMirror 5 and Monaco editors, it inserts plain text from a paste you start directly into the editor document through the editor's own API, so selection replacement and undo still work. It leaves keyboard/copy handlers and unsupported custom editors alone instead of forcing browser defaults into their hidden inputs. CodeMirror 6 and other rich editors keep their own clipboard behavior, so their paste restrictions may remain. It also overrides ordinary document-level `user-select` CSS. The editor adapters read plain text only from the paste event you initiate; it does not poll the clipboard, save its contents, or send them over the network.

Chrome internal pages, the Chrome Web Store, built-in PDF viewers and other protected browser surfaces cannot be modified. This version runs on HTTP/HTTPS, not local file URLs. It cannot change server-side restrictions, unlock read-only fields, or guarantee compatibility with every editor, shadow DOM, inline `!important` rule or iframe. Rich editors that rely on custom clipboard handlers may lose formatting or need Copycat turned off for their site.

### Sync across devices

Off by default, and switched on per device under **Sync** in settings. Copycat then keeps your switches, site rules, typing preferences, theme and update setting in step through the browser's own sync storage. That's your Google account in Chrome or your Mozilla account in Firefox, when the browser's sync is on; Copycat has no server of its own.

- Turning sync on adopts what's already in your account (from another device) and adds this device's site rules to it.
- After that, each device sends only what you changed on it. Removing a site rule on one device removes it everywhere, and if two devices change the same setting (the same switch of the same site), the later one to sync wins. If the account's settings have only partly arrived, Copycat waits for the rest before sending anything. Browser sync has no way to lock the account, so if two devices sync within moments of each other, before either has seen the other's change, the later one can undo the earlier one. Make that change again if it happens.
- Turning sync off on a device stops it there. Data already in the account stays for your other devices.
- Not synced: snippets and typed text, update-check results, and the sync switch itself. Keyboard shortcuts are kept by the browser per device. Chrome and Firefox can't share sync data.
- Browsers allow about 100 KB of sync data per extension, which is a few thousand site rules. Copycat splits the rules into 7 KB items to stay under the 8 KB per-item limit, and the settings page shows how much is used.
- Sync relies on the fixed extension ID above, so every computer must load the same Copycat build.

## Privacy and permissions

- `storage`: saves your switches, site rules, typing preferences and theme locally. Snippets use session storage, which is held in memory only. With sync turned on, settings are also stored in the browser's sync storage.
- `contextMenus`: adds the Copycat right-click items.
- `clipboardWrite`: lets the right-click copy tools and the picker write the text you chose to the clipboard. Copycat never reads the clipboard.
- `debugger` (Chrome only): attaches to the selected tab during an explicit typing run to send browser-level input and check focus; detaches when finished or stopped. The Firefox build doesn't request it.
- `activeTab`: reads the current page's hostname when you open the popup, allows its reload button to work, and lets **Copy text from area…** take a screenshot of the tab you started it on.
- Declared HTTP/HTTPS content scripts: run early in website frames to intercept blocking handlers. Chrome may describe this as permission to read and change website data.
- `offscreen` (Chrome only): an invisible extension page, opened on demand, that runs the OCR engine and writes text you chose to the clipboard. Chrome's service worker can't do either.
- `content_security_policy` allows `'wasm-unsafe-eval'` for extension pages so the bundled WebAssembly OCR engine can start. No remote code is allowed.
- HTTP/HTTPS host access (Firefox only): Firefox needs it for the content scripts and for the area screenshot, which Chrome covers with `activeTab`.

The page-world script wraps `addEventListener` and `removeEventListener` to record which clipboard and selection event types the page registers. It only counts them for the popup and passes every call through unchanged. No analytics, remote code, account, or backend, and no network requests unless you turn on update checks (one request a day for a version number) or sync (handled by the browser's own sync service). The OCR engine and its English data ship with the extension. In Firefox, the background page writes to the clipboard only for text you chose with a copy tool.

## Brand kit

Claude's original identity, assets and guidelines live in `brand/`. Open `brand/index.html` for the brand board, or read `brand/BRAND.md` for usage guidance.

## Development and verification

`npm install` then `npm test` runs fast unit tests (content script, settings, background menus, onboarding and migration). `npm run test:browser` (first run `npx playwright install chromium firefox` once) runs real-browser suites in installed Google Chrome, Playwright's Chromium and Firefox: popup and settings page, editor paste adapters, v2 features (lazy CSS, blocker detection, autofill, copy tools, picker, CodeMirror 6 and real Monaco), typing, typing into frames and editors over a raw DevTools connection, plain-text paste, Markdown, the area selector, OCR on 17 hard images in Chrome and Firefox, the real extension loaded in Chromium (fixed ID, offscreen OCR, clipboard, sync), awkward sites (apps with their own copy, paste and drag handling, web components, strict CSP, modal dialogs, pinch zoom), Firefox typing, and the real add-on in an installed Firefox. Three suites run at a time; set `TEST_JOBS` to change that. The Firefox add-on suite uses a throwaway profile, is skipped when Firefox isn't installed, and takes `FIREFOX_BIN` to test another version, such as 128, the oldest supported. The browser tests emulate Chrome storage and include real Ace and CodeMirror 5 paste tests (selection replacement, undo, read-only, opt-out), a Monaco API fixture, popup scopes and the settings page. They also cover typing pacing, batching, instant mode and Ace exact mode. They do not verify a signed-in CodeHS page; manual unpacked-extension verification is still recommended.

For a manual test, run `python3 -m http.server 8080` from the project root and open `http://localhost:8080/tests/restricted.html`. Compare selection, copy, paste and right-click with Copycat on and off. Test toggles, reload persistence, existing tabs, a rich editor, and a protected `chrome://` page. Stop the server with Ctrl+C.

Implementation uses Chrome's [content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts) in the isolated world at document start.

## Releasing

Releases are automatic. To ship a new version:

1. Add a `## [x.y.z]` section to `CHANGELOG.md` describing the changes (rename `## [Unreleased]` if there is one).
2. Bump `"version"` in `extension/manifest.json` to the same `x.y.z` (and `package.json` too, to keep them in step).
3. Merge or push to `main`.

`.github/workflows/release.yml` then runs `npm test` and the browser suites, zips the `extension` folder as `Copycat-vx.y.z.zip` (with an `INSTALL.txt` inside), and publishes GitHub release `vx.y.z` whose notes contain the install steps and that version's changelog. It only runs on `main`, and skips versions that already have a release. Pull requests run the same tests without publishing. If the changelog section is missing, the run fails and nothing is published. Run `npm run release:build` to preview the zip and notes in `dist/`.

## Website

`website/` is a plain static page with no server code. Its download button goes straight to GitHub:

- Without JavaScript, or if GitHub's API can't be reached, it opens the [latest release page](https://github.com/CoolColby23/Copycat/releases/latest).
- Otherwise `main.js` asks GitHub's public API for the newest release, then points the button at the Chrome or Firefox file for the visitor's browser and shows the version, size and "What's new" list.
- Each release also carries copies with fixed names, so these links always serve the newest build:
  - `https://github.com/CoolColby23/Copycat/releases/latest/download/Copycat-chrome.zip`
  - `https://github.com/CoolColby23/Copycat/releases/latest/download/Copycat-firefox.zip`
  - `https://github.com/CoolColby23/Copycat/releases/latest/download/Copycat-firefox.xpi`, once Mozilla signing is set up

The fixed-name copies start with v3.0.0; v2.0.0 has only the versioned files.

Host it anywhere that serves static files. On Vercel, set **Root Directory** to `website`; no environment variables are needed.

Preview it with `python3 -m http.server 8000 -d website`. The popup screenshots in `website/assets/popup-light.png` and `popup-dark.png` come from the real popup: run `npm run website:screenshots` after changing it.

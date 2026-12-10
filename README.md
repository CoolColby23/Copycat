# Copycat

A local-first Chrome extension that restores copy, cut, paste, text selection and right-click on websites that block them.

## Install in Chrome (Developer mode)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** in the upper-right corner.
3. Click **Load unpacked** and select this project's **extension** folder (not the project root).
4. Pin Copycat using Chrome's puzzle-piece Extensions menu.
5. Reload any website tabs that were already open before installing.

No build, account or API key is required. Keep the extension folder where it is; Chrome loads it from that location. After code changes, click the extension's reload icon in `chrome://extensions`, then reload your website tabs.

## What's new in v2

- **Customization**: separate switches for copy & cut, text selection, right-click and paste. Set them for every site or only the current one (popup **Everywhere / This site**). Typing speed (5–100 characters/second, or instant), countdown (none, 3, 5 or 10 seconds), theme, and a full settings page (gear icon, or right-click the toolbar icon → Options).
- **Details**: the popup shows what Copycat shielded on the current page, which code editor it detected, where an inherited site rule comes from, and whether the tab needs a reload. The toolbar icon turns grey on sites where Copycat is off. Typing shows a progress bar and time remaining.
- **Connections**: paste adapters for CodeMirror 5 and Monaco alongside Ace. Domain rules now cover subdomains: a rule on `example.com` applies to `www.example.com` unless that hostname has its own rule. The popup gets live typing progress from the service worker instead of polling it.
- **Use**: Alt+Shift+K toggles the current site. Alt+Shift+C starts the text picker (hover or use the arrow keys, then click or press Enter). Cmd/Ctrl+Enter in the typing box starts a run. The popup shows a character count and an estimated duration. Settings export and import as JSON.
- **Faster**: typing is paced on a schedule, so the speed you choose is the speed you get. Each step needs one focus round-trip instead of two. At high speeds, characters are sent in batches. Plain keydowns take a fast path in the content script.

- **Copy tools**: right-click **Copy as plain text** removes formatting, zero-width characters and non-breaking spaces. **Copy text from here** copies the text under the cursor, even behind transparent overlays. **Pick text to copy…** (also a popup button) highlights blocks as you hover: click to copy, ↑/↓ to grow or shrink the block, Escape to cancel. When nothing else renders, it falls back to CSS-hidden and pseudo-element text.
- **More editors**: paste adapters for Ace, CodeMirror 5, CodeMirror 6 and Monaco.
- **Embedded frames**: typing works in same-origin and cross-origin iframes.
- **Autofill** (off by default): removes `autocomplete="off"` so Chrome and password managers can fill forms. Turning it off puts the attributes back.
- **Snippets**: save typing text in the popup and reuse it. Snippets live in `chrome.storage.session` (memory only), clear when Chrome closes, and can be turned off in settings.
- **Restrictions found**: the popup lists the copy, paste and right-click listeners the page registered, inline handlers, `user-select: none` styles and `autocomplete="off"` fields, alongside what Copycat shielded.
- **Lighter on pages**: the selection-override stylesheet is only added after a page actually makes text unselectable (checked when you press, drag or select-all). Pages that don't block selection never pay the style-recalculation cost. When it is added, it sits in a CSS cascade layer, so it also beats page `!important` rules.
- **Welcome page**: opens on install (and once when updating from v1) with setup steps and an explanation of the debugging banner.

Upgrading from v1 keeps your settings. If the old **Copy & select** switch was off, copy, selection and right-click all stay off.

## Use

Copycat starts enabled on regular HTTP/HTTPS websites. Click its toolbar icon to turn it off for the current hostname, or press **Alt+Shift+K**. Use **Everywhere** to change the defaults, or **This site** to give the current hostname its own copy, selection, right-click and paste settings. A • marks switches that the current site overrides. **Reset this site** removes those overrides. The settings page lists every site rule and lets you add rules for whole domains.

Use your normal shortcuts: Cmd+C / Cmd+V on Mac, Ctrl+C / Ctrl+V on Windows and Linux, or right-click. Changes apply to loaded pages automatically. Reload a page if its scripts already intercepted an interaction, or after installing or updating the extension. Embedded frames use their own hostname's rules.

## Type into page

1. Open the destination website and click Copycat's toolbar icon.
2. Enter your text under **Type into page** (up to 20,000 characters) and pick a speed.
3. Click **Start** (or press Cmd/Ctrl+Enter). The popup closes. Click the destination text field before the countdown ends.
4. Keep that field focused. A `TYPE` toolbar badge shows while typing is running. Reopen the popup to see progress.
5. To stop, press **Escape**, press **Cmd+Shift+Y** (Mac) or **Ctrl+Shift+Y** (other systems), or click **Stop** in the popup. You can change shortcuts in `chrome://extensions/shortcuts`.

**Exact typing in code editors** is on by default. In Ace and Monaco, a run pauses auto-indent, auto-closing brackets and quotes, and (in Monaco) suggestion acceptance, then restores the editor's own options when it ends. In CodeMirror 5 and 6, text goes in through the editor's own API, bypassing Enter-indentation, closeBrackets and indent-on-input. Turn it off in settings if you want the editor to format as you type.

This mode uses Chrome DevTools Protocol input commands, not a clipboard paste. Chrome shows its debugging banner while typing. Your text is held in memory for the run only. It is never saved to extension storage, exported or sent to a server, and the popup clears it when a run starts. Switching tabs or navigating stops the run. Focus is checked before each step: if focus moves to another field, typing stops, though one step already in flight may finish. At speeds above 40 characters/second, a step can be several characters. Password fields and read-only inputs are excluded. A browser restart or service-worker restart cancels the run instead of resuming it.

Typing works in embedded frames. A focused cross-origin frame is reached through a frame debugging session, which is why v2 requires Chrome 125 or newer. Some custom editors may still not work. Autocomplete or application-specific input handlers can still change the result, so check it before submitting anything. This mode does not hide changes from the website or its history.

## Scope and limitations

For ordinary text fields, Copycat stops page handlers from receiving clipboard, selection, right-click and clipboard-shortcut events while preserving browser default actions. In Ace, CodeMirror 5 and Monaco editors, it inserts plain text from a paste you start directly into the editor document through the editor's own API, so selection replacement and undo still work. It leaves keyboard/copy handlers and unsupported custom editors alone instead of forcing browser defaults into their hidden inputs. CodeMirror 6 and other rich editors keep their own clipboard behavior, so their paste restrictions may remain. It also overrides ordinary document-level `user-select` CSS. The editor adapters read plain text only from the paste event you initiate; it does not poll the clipboard, save its contents, or send them over the network.

Chrome internal pages, the Chrome Web Store, built-in PDF viewers and other protected browser surfaces cannot be modified. This version runs on HTTP/HTTPS, not local file URLs. It cannot turn images/canvas into selectable text, change server-side restrictions, unlock read-only fields, or guarantee compatibility with every editor, shadow DOM, inline `!important` rule or iframe. Rich editors that rely on custom clipboard handlers may lose formatting or need Copycat turned off for their site.

## Privacy and permissions

- `storage`: saves your switches, site rules, typing preferences and theme locally. Snippets use session storage, which is held in memory only.
- `contextMenus`: adds the Copycat right-click items.
- `clipboardWrite`: lets the right-click copy tools and the picker write the text you chose to the clipboard. Copycat never reads the clipboard.
- `debugger`: attaches to the selected tab during an explicit typing run to send browser-level input and check focus; detaches when finished or stopped.
- `activeTab`: reads the current page's hostname when you open the popup and allows its reload button to work.
- Declared HTTP/HTTPS content scripts: run early in website frames to intercept blocking handlers. Chrome may describe this as permission to read and change website data.

The page-world script wraps `addEventListener` to record which clipboard and selection event types the page registers. It only counts them for the popup and passes every call through unchanged. No analytics, external requests, remote code, background clipboard API access, account, or backend. All shipped assets are local.

## Brand kit

Claude's original identity, assets and guidelines live in `brand/`. Open `brand/index.html` for the brand board, or read `brand/BRAND.md` for usage guidance.

## Development and verification

`npm install` then `npm test` runs fast unit tests (content script, settings, background menus, onboarding and migration). `npm run test:browser` runs real-browser suites in installed Google Chrome: popup and settings page, editor paste adapters, v2 features (lazy CSS, blocker detection, autofill, copy tools, picker, CodeMirror 6 and real Monaco), typing, and typing into frames and editors over a raw DevTools connection. The browser tests emulate Chrome storage and include real Ace and CodeMirror 5 paste tests (selection replacement, undo, read-only, opt-out), a Monaco API fixture, popup scopes and the settings page. They also cover typing pacing, batching, instant mode and Ace exact mode. They do not verify a signed-in CodeHS page; manual unpacked-extension verification is still recommended.

For a manual test, run `python3 -m http.server 8080` from the project root and open `http://localhost:8080/tests/restricted.html`. Compare selection, copy, paste and right-click with Copycat on and off. Test toggles, reload persistence, existing tabs, a rich editor, and a protected `chrome://` page. Stop the server with Ctrl+C.

Implementation uses Chrome's [content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts) in the isolated world at document start.

## Releasing

Releases are automatic. To ship a new version:

1. Add a `## [x.y.z]` section to `CHANGELOG.md` describing the changes.
2. Bump `"version"` in `extension/manifest.json` to the same `x.y.z` (and `package.json` too, to keep them in step).
3. Merge or push to `main`.

`.github/workflows/release.yml` then runs `npm test`, zips the `extension` folder as `Copycat-vx.y.z.zip` (with an `INSTALL.txt` inside), and publishes GitHub release `vx.y.z` whose notes contain the install steps and that version's changelog. It only runs on `main`, and skips versions that already have a release. If the changelog section is missing, the run fails and nothing is published. Run `npm run release:build` to preview the zip and notes in `dist/`.

## Website

`website/` is a static download page with no build step. It asks the GitHub API for the newest release and points its button at that release's `Copycat-v<version>.zip`, so it updates on its own whenever the release workflow publishes. Set the repository in the `copycat-repo` meta tag in `website/index.html` (format `owner/name`). To deploy on Vercel, import the repo, set **Root Directory** to `website`, and leave the framework preset as **Other**. Preview locally with `python3 -m http.server 8000 -d website`.

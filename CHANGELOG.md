# Changelog

Each GitHub release's notes come from its section below. To ship a release, run `npm run release:bump -- x.y.z` (or edit `"version"` in `extension/manifest.json` yourself and add a `## [x.y.z]` section here), write the notes, and push to `main`.

## [Unreleased]

- **Picker shortcut**: Alt+Shift+C starts *Pick text to copy* on the current page. The picker starts under your mouse pointer, Enter copies the highlighted block, and the highlight follows the page as it scrolls.

## [2.0.0]

**Requires Chrome 125 or newer.** Chrome will ask you to approve two new permissions: right-click menu items, and writing text you chose to copy to the clipboard.

- **Customization**: separate switches for copy & cut, text selection, right-click, paste and autofill. Set them for every site or only the current one (popup **Everywhere / This site**). A rule on a domain also covers its subdomains. Also: typing speed (5–100 characters/second, or instant), countdown (none, 3, 5 or 10 seconds), theme, and a full settings page with export and import.
- **Right-click copy tools**: **Copy as plain text** strips formatting and invisible characters. **Copy text from here** copies the text under the cursor, even behind transparent overlays. **Pick text to copy…** (also a popup button) lets you hover any block and click to copy it.
- **Editors**: paste works in Ace, CodeMirror 5, CodeMirror 6 and Monaco. **Exact typing** keeps code editors from re-indenting or auto-closing brackets in the text you type.
- **Typing**: works inside embedded frames, including cross-origin ones. Snippets you save in the popup are kept in memory until Chrome closes. A progress bar shows time remaining. Cmd/Ctrl+Enter starts a run.
- **Details**: the popup lists the copy restrictions it found on the page and what it shielded, names any code editor it detected, and warns when a tab needs a reload. The toolbar icon turns grey on sites where Copycat is off.
- **Autofill** (off by default): removes `autocomplete="off"` so Chrome and password managers can fill forms.
- **Faster**: the selection override loads only on pages that actually block selection. Typing runs at the speed you choose, with fewer checks per step.
- **Shortcuts**: Alt+Shift+K turns Copycat on or off for the current site.
- **Welcome page** with setup steps, shown on install and once when updating from v1.

Upgrading from v1 keeps your settings.

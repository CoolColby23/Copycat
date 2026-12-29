# Changelog

Each GitHub release's notes come from its section below. To ship a release, run `npm run release:bump -- x.y.z` (or edit `"version"` in `extension/manifest.json` yourself and add a `## [x.y.z]` section here), write the notes, and push to `main`.

## [Unreleased]

- **Sync no longer overwrites an account that is still arriving.** An edit made while your account's settings are only partly there now waits for the rest instead of replacing it.
- Two quick edits on one device can't undo each other when the first is slow to sync, and changes to different switches of the same site, or to different typing settings, on two devices are now both kept.
- After syncing too often, the retry a minute later now happens even when the browser is idle.
- **Your text isn't lost when typing fails or is stopped.** The popup offers it back for a few minutes. It's kept in memory only.
- Turning Copycat off for a site now also covers the site's blank embedded frames, which some rich editors type into.
- Monaco editors get all their own settings back after exact typing. In Firefox, typing works in Monaco editors that can't be reached from outside, instead of stopping with a read-only message.
- **Copy as Markdown** leaves out hidden list items, table cells and code, keeps text such as `<em>` as text, and drops script links however they are written.
- **Copy as plain text** keeps indentation and blank lines, so copied code stays intact.
- **Keyboard**: the picker's arrow keys also reach the blocks beside and inside the current one. *Copy text from area* works with the arrow keys (Shift resizes) and Enter. *Import* can be reached with Tab, and removing a rule or snippet keeps your place in the list.
- Screen readers hear typing progress in quarters instead of every character.
- The settings page says when something couldn't be saved, and explains rules such as `com` or `co.uk` that don't match one site.
- Pages can no longer press the picker's keys for you.
- Turning Autofill off keeps values the page has set since. The *Restrictions found* counts skip repeated and removed listeners and include nested styles. *Copy text from here* says when the copy itself failed.
- A failed update check is tried again after an hour instead of a day.
- The text reader's engine is now the version its library asks for (Tesseract core 7.0.0).

## [3.0.0]

**One-time change for Chrome:** Copycat now has a fixed extension ID, so Chrome treats this version as a new extension and settings saved by earlier copies aren't carried over. Before updating, use **Export** in settings; afterwards, use **Import**. From now on the ID stays the same wherever the folder is. The install steps below explain it.

- **Right-click is now off by default.** Few sites block the context menu, and leaving it alone avoids clashing with sites that draw their own. Turn on *Right-click* in the popup for a site that blocks it. Settings you import or sync keep your own choice.
- **Firefox**: Copycat now has a Firefox build (Firefox 128 or newer), from the same code. Releases include a Firefox zip, plus a signed .xpi when Mozilla signing is set up. In Firefox, *Type into page* inserts text directly instead of using a debugger, so no banner appears.
- **Copy text from images**: right-click an image, or use *Copy text from area…* (right-click menu, the popup's **Read area** button, or Alt+Shift+O) and drag over any part of the page. The text is read on your device by a bundled OCR engine (English) and copied. Nothing is uploaded. Tight crops get a margin, white text on transparent images is read on a dark backdrop, unsure results are retried at a larger size, columns stay apart, and noise specks are dropped.
- **Picker shortcut**: Alt+Shift+C starts *Pick text to copy* on the current page. The picker starts under your mouse pointer (or mid-page if it hasn't moved yet), Enter copies the highlighted block, and the highlight follows the page as it scrolls.
- **Pick several blocks**: in the picker, Shift+click (or Shift+Enter) adds a block, and Shift+clicking it again removes it. A plain click or Enter copies them all in page order, separated by blank lines.
- **Copy as Markdown**: right-click a selection, or press M in the picker. Keeps headings, links, lists, code blocks and tables.
- **Plain-text paste** (off by default, per site): pasting into rich editors drops fonts, colors and links. Uses only the paste you started; the clipboard is never read.
- **Invisible selections**: on pages that make highlighted text transparent, Copycat shows the selection again.
- **Sync across devices** (off by default, per device): switches, site rules, typing preferences, theme and update setting follow you through your browser's own sync (Google account in Chrome, Mozilla account in Firefox). Snippets and typed text never sync. A change you just made always wins over an older copy from the account, and *Sync now* stops instead of overwriting the account when it can't read it.
- **Update checks** (off by default): once a day, Copycat can ask GitHub for the newest version number and tell you in the popup when one is out. *Check now* is in settings.
- **Filter site rules**: the settings page has a filter box once you have two or more site rules.
- In Chrome, copy tools fall back to an offscreen helper page when a page can't write to the clipboard.
- Fixed text selection on pages where only a parent element blocks it. Firefox reports those children differently, so Copycat missed them.
- Fixed an empty bar at the top of the popup, and the "Get the new version" link and rule filter showing on the settings page when they should be hidden.
- Fixed the empty snippets note in the popup, which was drawn as a cramped pill.
- *Read area* now closes an open picker first instead of doing nothing, and the picker closes an open area selector.
- Dragging past the edge of the window while reading an area now stops at the edge.
- **Fewer clashes with ordinary sites**: Copycat now steps aside where the browser would do nothing by itself. Pasting a screenshot into a comment box uploads again, spreadsheets and whiteboards can copy their own cells and shapes, drag-and-drop boards work, and web terminals keep Ctrl+C, A and X. On a Mac, only Cmd shortcuts are treated as clipboard shortcuts.
- The picker, area selector and messages now show above open dialogs. The picker reads text inside web components, and *Read area* works on a page you've magnified by pinching.
- Copying plain text keeps joined emoji and Persian and Hindi spelling intact, and hidden text no longer brings along the page's code.
- Setting a switch for one site now sticks when a rule on its parent domain says otherwise.
- On pages Copycat can't run on, the popup now shows your real switches and lets you change them for every site.
- Domains with ports or accented letters can be added as site rules. *Reset everything* also clears saved snippets.
- *Customize shortcuts* in Firefox 128–136, which can't open the shortcut editor for add-ons, now says where to find it.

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

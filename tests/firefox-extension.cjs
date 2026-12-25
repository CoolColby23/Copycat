// The real add-on in a real, installed Firefox (throwaway profile, headless),
// from the same build that ships. Uses the actual keyboard commands, so the
// screenshot permission comes from activeTab exactly as it does for people.
// Set FIREFOX_BIN to test another version, such as 128, the oldest supported.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { launch, findFirefox, pause } = require('./lib/marionette.cjs');
const { firefoxManifest, GECKO_ID } = require('../scripts/firefox-manifest.cjs');
const PORT = Number(process.env.TEST_PORT) || 8783;

const PAGE = `<!doctype html><title>Page</title><style>body{margin:0;font:20px Arial}.no{user-select:none}::selection{background:transparent}</style>
  <p id="blocked" class="no" style="margin:20px">Blocked words to select</p>
  <canvas id="sign" width="700" height="110" style="display:block"></canvas>
  <textarea id="box"></textarea><div id="rich" contenteditable="true" style="min-height:30px"></div>
  <script>const g=document.getElementById('sign').getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,700,110);g.fillStyle='#000';g.font='44px Arial';g.fillText('Firefox reads 5162',20,70);
  for (const type of ['copy','cut','paste','selectstart']) document.addEventListener(type, e => e.preventDefault());</script>`;

(async () => {
  if (!findFirefox()) {
    console.log('Firefox extension SKIPPED: no installed Firefox found (set FIREFOX_BIN).');
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copycat-addon-'));
  fs.cpSync('extension', dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(firefoxManifest(JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8')))));
  const server = http.createServer((req, res) => {
    const headers = { 'content-type': 'text/html; charset=utf-8' };
    if (req.url === '/strict') headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'";
    res.writeHead(200, headers); res.end(PAGE);
  });
  await new Promise(resolve => server.listen(PORT, resolve));
  const firefox = await launch({ port: PORT + 20000 });
  try {
    const version = await firefox.chrome(async () => Services.appinfo.version);
    assert.equal(await firefox.install(dir), GECKO_ID);
    const uuid = await firefox.chrome(async id => WebExtensionPolicy.getByID(id).mozExtensionHostname, GECKO_ID);
    const until = async (check, label) => { let last; for (let i = 0; i < 100; i++) { last = await check(); if (last) return last; await pause(100); } assert.fail(`${label} (Firefox ${version})`); };
    const clipboard = () => firefox.chrome(async () => navigator.clipboard.readText());
    const command = name => firefox.chrome(async name => { const keys = [...document.querySelectorAll('keyset[id^="ext-keyset"] key')]; const key = keys.find(item => item.getAttribute('data-l10n-args')?.includes(name)) || keys.find(item => item.getAttribute('key')?.toUpperCase() === name && item.getAttribute('modifiers')?.includes('alt')); if (!key) throw Error('no key for ' + name); key.doCommand(); }, name);
    const pointer = actions => firefox.act([{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }]);
    const move = (x, y, duration = 60) => ({ type: 'pointerMove', x: Math.round(x), y: Math.round(y), duration });
    const down = { type: 'pointerDown', button: 0 }, up = { type: 'pointerUp', button: 0 };
    const box = id => firefox.run(async id => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }, id);
    await until(() => firefox.chrome(async () => gBrowser.tabs.some(tab => tab.linkedBrowser.currentURI.spec.endsWith('/welcome.html'))), 'welcome page opens on install');

    const web = await firefox.tab();
    for (const url of ['/', '/strict']) {
      // 1. Selecting blocked text, also under a page CSP that forbids scripts.
      await firefox.go(`http://localhost:${PORT}${url}`);
      await pause(300);
      const text = await box('blocked');
      await pointer([move(text.x + 1, text.y + 12), down, move(text.x + 220, text.y + 12, 200), up]);
      assert.match(await firefox.run(async () => String(getSelection())), /^Blocked words/, `selection on ${url} (Firefox ${version})`);
      assert.equal(await firefox.run(async () => getComputedStyle(document.getElementById('blocked')).userSelect), 'text');
      // 2. Picker, from its real keyboard command, writes the clipboard.
      await firefox.chrome(async () => navigator.clipboard.writeText('before'));
      await command('C');
      await pause(200);
      await pointer([move(text.x + 40, text.y + 12), move(text.x + 44, text.y + 12), down, up]);
      await until(async () => (await clipboard()) === 'Blocked words to select', `picker copies on ${url}`);
    }

    // 3. Read area: screenshot through activeTab, OCR in the background page.
    await firefox.go(`http://localhost:${PORT}/`);
    await pause(300);
    const sign = await box('sign');
    await command('O');
    await pause(200);
    await pointer([move(sign.x + 5, sign.y + 5), down, move(sign.x + 500, sign.y + 100, 200), up]);
    await until(async () => /Firefox reads 5162/.test(await clipboard()), 'area text reaches the clipboard');

    // 4. Off for this site: the page's own rules apply, and on again.
    await command('K');
    await until(() => firefox.run(async () => { const e = new Event('selectstart', { bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; }), 'site switch off');
    await command('K');
    await until(() => firefox.run(async () => { const e = new Event('selectstart', { bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return !e.defaultPrevented; }), 'site switch on');

    // 5. Settings page: controls, storage.sync both ways.
    const web2 = await firefox.tab();
    await firefox.go(`moz-extension://${uuid}/options.html`);
    await pause(300);
    assert.equal(await firefox.run(async () => document.getElementById('sync').checked), false);
    await firefox.run(async () => { document.getElementById('theme').value = 'dark'; document.getElementById('theme').dispatchEvent(new Event('change')); document.getElementById('sync').click(); });
    await until(() => firefox.run(async () => (await chrome.storage.sync.get('prefs')).prefs?.theme === 'dark'), 'settings reach storage.sync');
    await until(() => firefox.run(async () => /Last synced/.test(document.getElementById('sync-line').textContent)), 'sync line');
    await firefox.run(async () => chrome.storage.sync.set({ prefs: { theme: 'light', paste: false }, shards: 1, sites0: { 'work.com': true } }));
    await until(() => firefox.run(async () => { const local = await chrome.storage.local.get(null); return local.theme === 'light' && local.paste === false && local.sites['work.com'] === true; }), 'account change applied');
    await firefox.run(async () => chrome.storage.local.set({ paste: true, typing: { cps: 0, countdown: 0, exact: true } }));

    // 6. Type into page, started from an extension page as the popup does.
    const tabId = await firefox.run(async url => (await chrome.tabs.query({})).find(tab => tab.url === url).id, `http://localhost:${PORT}/`);
    for (const [id, read] of [['box', 'value'], ['rich', 'innerText']]) {
      await firefox.show(web);
      const field = await box(id);
      await pointer([move(field.x + 10, field.y + 10), down, up]);
      await firefox.show(web2);
      await firefox.run(async tabId => { setTimeout(async () => { window.typed = await chrome.runtime.sendMessage({ type: 'typing-start', tabId, text: 'Héllo\nfrom Firefox' }); }, 700); }, tabId);
      await firefox.show(web);
      await until(async () => /^Héllo\s+from Firefox\s*$/.test(await firefox.run(async (id, read) => document.getElementById(id)[read], id, read)), `typing into #${id}`);
    }
    const errors = await firefox.chrome(async uuid => Services.console.getMessageArray().map(item => String(item.message)).filter(text => text.includes(uuid) && /Error/.test(text) && !/context unloaded|Conduits/.test(text)), uuid);
    assert.deepEqual(errors, []);
    console.log(`Firefox extension passed in Firefox ${version}: selection (also under a strict CSP), picker and Read area from their shortcuts, on-device OCR, clipboard, site switch, settings page, sync both ways, typing.`);
  } finally {
    await firefox.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });

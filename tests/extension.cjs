// End to end with the real extension loaded in Chromium: the service worker,
// offscreen document, bundled OCR engine (under the extension's CSP), the
// visible-tab screenshot and the clipboard. A test copy of the extension adds
// <all_urls> so the screenshot works without the click that grants activeTab.
const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
// Fixed by the "key" in extension/manifest.json.
const EXPECTED_ID = 'akhimlkbfgacgldleafodjpkfgidchnj';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { serve } = require('./helpers.cjs');
const PORT = 8775;

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copycat-ext-'));
  fs.cpSync('extension', dir, { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  const server = await serve(PORT, {
    // Loaded from 127.0.0.1 by a localhost page: another origin, so the page
    // can't read its pixels and Copycat reads it from a screenshot instead.
    '/remote.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="560" height="110"><rect width="560" height="110" fill="#fff6d6"/><text x="20" y="68" font-family="Arial" font-size="40" fill="#5a3a00">Foreign image 9031</text></svg>',
    '/': `<!doctype html><title>OCR</title><body style="margin:0;background:#fff">
      <canvas id="sign" width="760" height="200"></canvas>
      <script>const g=document.getElementById('sign').getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,760,200);
      g.fillStyle='#000';g.font='48px Arial';g.fillText('Pixels hold words too',20,80);g.fillText('Copycat reads 2026',20,160);
      const img=new Image();img.id='pic';img.src=document.getElementById('sign').toDataURL();img.style.display='block';document.body.append(img);</script>
      <img id="remote" alt="" style="display:block;margin:20px 40px" src="http://127.0.0.1:${PORT}/remote.svg">
      <div style="height:1400px"></div>
      <div id="banner" style="background:#1d2b4a;color:#f4f4f4;font:600 26px Georgia,serif;padding:24px 30px;width:620px;margin-left:40px">Scrolled banner reads 4,817 at 2x<br><span style="font:15px Arial;color:#c9d3e6">Small print under it, light on dark.</span></div>
      <div style="height:1400px"></div>`
  });
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1000, height: 700 },
    deviceScaleFactor: 2, // A HiDPI screen: screenshots are twice the CSS size.
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`]
  });
  try {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent('serviceworker');
    const extensionId = new URL(worker.url()).host;
    // 0. The manifest key pins the ID, so storage, shortcuts and sync survive
    // reinstalling from a different folder.
    const der = Buffer.from(JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8')).key, 'base64');
    const fromKey = [...require('crypto').createHash('sha256').update(der).digest('hex').slice(0, 32)]
      .map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
    assert.equal(fromKey, EXPECTED_ID, 'manifest key maps to the published extension ID');
    assert.equal(extensionId, EXPECTED_ID, 'Chromium loads Copycat under the fixed ID');
    // The welcome page opens on install; wait for it, then put the test page in front.
    for (let i = 0; i < 50 && !context.pages().some(p => p.url().includes('welcome.html')); i++) await new Promise(r => setTimeout(r, 100));
    assert.ok(context.pages().some(p => p.url().includes('welcome.html')), 'welcome page opens on install');
    const page = await context.newPage();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `http://localhost:${PORT}` });
    await page.goto(`http://localhost:${PORT}/`);
    await page.waitForFunction(() => document.getElementById('pic')?.complete);
    await page.bringToFront();
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    const tabId = await worker.evaluate(async url => (await chrome.tabs.query({ url })).at(0).id, page.url());

    // 1. Area: screenshot → crop → offscreen OCR → clipboard.
    await page.evaluate(() => navigator.clipboard.writeText('before'));
    await worker.evaluate(async ({ tabId }) => {
      const tab = await chrome.tabs.get(tabId);
      await ocrRect(tab, { rect: { x: 0, y: 0, width: 760, height: 200 }, width: 1000 });
    }, { tabId });
    const fromArea = await clipboard();
    assert.match(fromArea, /Pixels hold words too/);
    assert.match(fromArea, /Copycat reads 2026/);
    assert.equal(await worker.evaluate(() => chrome.offscreen.hasDocument()), true);

    // 2. Image: right-click it, then "Copy text from image" (pixels come from the page).
    await page.evaluate(() => navigator.clipboard.writeText('before'));
    await page.bringToFront();
    await page.locator('#pic').click({ button: 'right' });
    await page.keyboard.press('Escape');
    await worker.evaluate(async ({ tabId }) => ocrImage(await chrome.tabs.get(tabId), 0), { tabId });
    assert.match(await clipboard(), /Pixels hold words too/);

    // 2a. A cross-origin image falls back to the visible-tab screenshot.
    await page.evaluate(() => navigator.clipboard.writeText('before'));
    await page.locator('#remote').scrollIntoViewIfNeeded();
    await page.locator('#remote').click({ button: 'right' });
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => { const c = document.createElement('canvas'); c.getContext('2d').drawImage(document.getElementById('remote'), 0, 0); try { c.toDataURL(); return false; } catch { return true; } }), true, 'the image really is cross-origin');
    await worker.evaluate(async ({ tabId }) => ocrImage(await chrome.tabs.get(tabId), 0), { tabId });
    assert.match(await clipboard(), /Foreign image 9031/);

    // 2b. The real drag-to-read overlay on a scrolled page: CSS pixels map onto
    // the 2x screenshot, the overlay is gone before the capture, and the
    // drag may run past the text.
    await page.evaluate(() => navigator.clipboard.writeText('before'));
    await page.locator('#banner').scrollIntoViewIfNeeded();
    await page.evaluate(() => scrollBy(0, -200));
    await worker.evaluate(() => { globalThis.told = []; const send = chrome.tabs.sendMessage.bind(chrome.tabs); chrome.tabs.sendMessage = (id, message, options) => { told.push(message.message || message.type); return send(id, message, options); }; });
    await worker.evaluate(async ({ tabId }) => chrome.tabs.sendMessage(tabId, { type: 'start-area' }, { frameId: 0 }), { tabId });
    const banner = await page.locator('#banner').boundingBox();
    await page.mouse.move(banner.x - 6, banner.y - 6);
    await page.mouse.down();
    await page.mouse.move(banner.x + banner.width / 2, banner.y + banner.height / 2, { steps: 4 });
    await page.mouse.move(banner.x + banner.width + 40, banner.y + banner.height + 10, { steps: 4 });
    await page.mouse.up();
    for (let i = 0; i < 100 && (await clipboard()) === 'before'; i++) await new Promise(r => setTimeout(r, 100));
    const fromDrag = await clipboard();
    assert.match(fromDrag, /Scrolled banner reads 4,817 at 2x/, `${fromDrag} / ${await worker.evaluate(() => told.join(' | '))}`);
    assert.match(fromDrag, /Small print under it, light on dark\./, fromDrag);
    assert.equal(await page.evaluate(() => [...document.documentElement.children].some(e => e.style.cursor === 'crosshair')), false, 'overlay removed');

    // 2c. Several reads in a row outrun Chrome's two screenshots a second.
    await page.evaluate(() => scrollTo(0, 0));
    await worker.evaluate(async tabId => { for (let i = 0; i < 3; i++) await chrome.tabs.captureVisibleTab({ format: 'png' }).catch(() => {}); await ocrRect(await chrome.tabs.get(tabId), { rect: { x: 0, y: 0, width: 760, height: 100 }, width: 1000 }); }, tabId);
    assert.match(await clipboard(), /Pixels hold words too/);

    // 2d. A page that has since been replaced is never read.
    await worker.evaluate(() => writeClipboard('kept'));
    await worker.evaluate(async tabId => { await ocrRect(await chrome.tabs.get(tabId), { rect: { x: 0, y: 0, width: 760, height: 100 }, width: 1000, page: 'an earlier page' }); }, tabId);
    assert.equal(await clipboard(), 'kept');

    // 2e. A page can't point the image command at something you didn't right-click.
    await page.mouse.click(5, 400, { button: 'right' });
    const target = () => worker.evaluate(tabId => chrome.tabs.sendMessage(tabId, { type: 'ocr-image' }, { frameId: 0 }), tabId);
    const chosen = await target();
    await page.evaluate(() => document.querySelector('img, canvas').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true })));
    assert.deepEqual(await target(), chosen);

    // 2f. Blank and srcdoc frames follow the rules of the page that made them.
    const prevented = () => page.evaluate(async () => {
      const results = {};
      for (const [name, setup] of [['blank', () => {}], ['srcdoc', frame => { frame.srcdoc = '<p>words</p>'; }]]) {
        const frame = document.createElement('iframe'); setup(frame);
        const loaded = new Promise(r => { frame.onload = r; });
        document.body.append(frame); if (name === 'srcdoc') await loaded;
        await new Promise(r => setTimeout(r, 200));
        const inside = frame.contentDocument;
        inside.addEventListener('selectstart', e => e.preventDefault());
        const event = new frame.contentWindow.Event('selectstart', { bubbles: true, cancelable: true });
        inside.body.dispatchEvent(event);
        results[name] = event.defaultPrevented; frame.remove();
      }
      return results;
    });
    assert.deepEqual(await prevented(), { blank: false, srcdoc: false }, 'unblocked while Copycat is on');
    await worker.evaluate(() => chrome.storage.local.set({ sites: { localhost: false } }));
    assert.deepEqual(await prevented(), { blank: true, srcdoc: true }, 'left alone once the site is off');
    await worker.evaluate(() => chrome.storage.local.set({ sites: {} }));

    // 3. Clipboard fallback for content scripts goes through the offscreen page.
    const wrote = await worker.evaluate(() => writeClipboard('from the service worker'));
    assert.equal(wrote, true);
    assert.equal(await clipboard(), 'from the service worker');

    // 4. Pages load under the extension CSP; the settings page shows the update section.
    const options = await context.newPage();
    const optionErrors = [];
    options.on('pageerror', e => optionErrors.push(e.message));
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await options.locator('#updates').waitFor();
    assert.equal(await options.locator('#updates').isChecked(), false, 'update checks are off by default');
    assert.deepEqual(optionErrors, []);

    // 4a. On a page Copycat can't run on, the popup still shows and sets the
    // switches for everywhere, but not for this site.
    const popup = await context.newPage();
    popup.on('pageerror', e => optionErrors.push(e.message));
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.locator('#copy:not([disabled])').waitFor();
    assert.equal(await popup.locator('#copy').isChecked(), true);
    assert.equal(await popup.locator('#menu').isChecked(), false);
    assert.equal(await popup.locator('input[name=scope][value=site]').isDisabled(), true);
    assert.equal(await popup.locator('#enabled').isDisabled(), true);
    await popup.locator('#plain').check();
    for (let i = 0; i < 50 && !(await worker.evaluate(async () => (await chrome.storage.local.get('plain')).plain)); i++) await new Promise(r => setTimeout(r, 50));
    assert.equal(await worker.evaluate(async () => (await chrome.storage.local.get('plain')).plain), true);
    await popup.close();

    // 5. Sync, with the browser's real storage.sync: off until switched on,
    // then local edits reach it and changes from "another device" come back.
    const waitFor = async (check, label) => {
      for (let i = 0; i < 60; i++) { if (await worker.evaluate(check)) return; await new Promise(r => setTimeout(r, 100)); }
      assert.fail(label);
    };
    assert.deepEqual(await worker.evaluate(() => chrome.storage.sync.get(null)), {}, 'nothing synced before opting in');
    assert.equal(await options.locator('#sync').isChecked(), false);
    await worker.evaluate(() => chrome.storage.local.set({ theme: 'dark', sites: { 'school.edu': false } }));
    await options.locator('#sync').check();
    await waitFor(async () => (await chrome.storage.sync.get('prefs')).prefs?.theme === 'dark', 'settings pushed after opting in');
    assert.deepEqual((await worker.evaluate(() => chrome.storage.sync.get('sites0'))).sites0, { 'school.edu': false });
    await options.locator('#sync-line').filter({ hasText: 'Last synced' }).waitFor();
    await worker.evaluate(() => chrome.storage.sync.set({ prefs: { theme: 'light', paste: false }, shards: 1, sites0: { 'work.com': true } }));
    await waitFor(async () => { const l = await chrome.storage.local.get(null); return l.theme === 'light' && l.paste === false && l.sites['work.com'] === true && !('school.edu' in l.sites); }, 'remote change applied locally');
    await options.locator('#sync').uncheck();
    await waitFor(async () => !(await chrome.storage.local.get('sync')).sync, 'sync turned off');
    assert.deepEqual(optionErrors, []);

    console.log('Extension passed: fixed ID, real service worker + offscreen OCR from a screenshot area, an image, a cross-origin image and a drag on a scrolled 2x page, clipboard writes via the offscreen page, settings page under the extension CSP, settings sync both ways.');
  } finally {
    await context.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });

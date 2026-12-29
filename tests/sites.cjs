// Awkward sites, with the real extension in Chromium (isolated world, real
// messaging): apps with their own copy, paste and drag handling must keep
// working, blockers must still be beaten, and the overlays must work above
// modal dialogs, inside web components and under a strict page CSP.
const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const PORT = 8781;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

const APP = `<!doctype html><title>App</title><style>*{font:16px Arial}.card{width:120px;height:40px;background:#cde}#drop{width:200px;height:80px;background:#eee}</style>
  <p id="text">Some page text to copy.</p>
  <div id="card" class="card" draggable="true">Card</div><div id="drop">Drop</div>
  <textarea id="box"></textarea><div id="board" tabindex="0">board</div>
  <x-note id="note"></x-note>
  <script>
    window.log = [];
    customElements.define('x-note', class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<style>p{color:#123}</style><p>Words in a component</p>'; } });
    document.getElementById('card').addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', 'card-1'); log.push('dragstart'); });
    document.getElementById('drop').addEventListener('dragover', e => e.preventDefault());
    document.getElementById('drop').addEventListener('drop', e => { e.preventDefault(); log.push('drop ' + e.dataTransfer.getData('text/plain')); });
    // Copies its own selected cells when no text is selected; blocks text copying.
    document.addEventListener('copy', e => { e.preventDefault(); if (getSelection().isCollapsed) { e.clipboardData.setData('text/plain', 'cells A1:B2'); log.push('app copy'); } else log.push('blocked copy'); });
    document.addEventListener('paste', e => { e.preventDefault(); log.push('paste ' + [...e.clipboardData.types].join()); });
  </script>`;
const DIALOG = `<!doctype html><title>Dialog</title><style>body{font:20px Arial}</style><p>Behind the dialog</p>
  <dialog id="d" style="width:500px;height:260px;border:0"><p id="inside">Inside the dialog 4821</p></dialog><script>d.showModal()</script>`;

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copycat-sites-'));
  fs.cpSync('extension', dir, { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['<all_urls>']; // Screenshots without the click that grants activeTab.
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  const server = http.createServer((req, res) => {
    const headers = { 'content-type': 'text/html; charset=utf-8' };
    if (req.url === '/strict') headers['content-security-policy'] = "default-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'";
    res.writeHead(200, headers);
    res.end({ '/app': APP, '/dialog': DIALOG, '/strict': '<!doctype html><title>Strict</title><p id="text">Strict policy text</p>', '/zoom': '<!doctype html><title>Zoom</title><body style="margin:0"><p style="position:absolute;left:560px;top:380px;margin:0;font:16px Arial">Zoomed words 7305</p>' }[req.url] || '');
  });
  await new Promise(resolve => server.listen(PORT, resolve));
  const context = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true, viewport: { width: 1000, height: 700 }, args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`] });
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `http://localhost:${PORT}` });
    // The welcome page opens on install and takes the front; let it finish.
    for (let i = 0; i < 100 && !context.pages().some(p => p.url().includes('welcome.html')); i++) await new Promise(r => setTimeout(r, 100));
    context.setDefaultTimeout(10000);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const open = async name => { await page.goto(`http://localhost:${PORT}${name}`); await page.bringToFront(); };
    const tell = type => worker.evaluate(async ({ url, type }) => {
      const [tab] = await chrome.tabs.query({ url });
      return chrome.tabs.sendMessage(tab.id, { type }, { frameId: 0 });
    }, { url: page.url(), type });
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    const reset = () => page.evaluate(async () => { log.length = 0; await navigator.clipboard.writeText('before'); });
    const until = async (check, label) => { for (let i = 0; i < 80; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(`${label}; clipboard: ${await clipboard()}`); };
    const log = () => page.evaluate(() => log);

    // 1. The page's own drag and drop.
    await open('/app');
    await page.locator('#card').dragTo(page.locator('#drop'));
    assert.deepEqual(await log(), ['dragstart', 'drop card-1']);

    // 2. Copy: the app's own when no text is selected, the browser's when some is.
    await reset();
    await page.locator('#board').click();
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.keyboard.press(`${mod}+c`);
    assert.equal(await clipboard(), 'cells A1:B2');
    await reset();
    await page.locator('#text').click({ clickCount: 3 });
    await page.keyboard.press(`${mod}+c`);
    assert.equal((await clipboard()).trim(), 'Some page text to copy.');
    assert.deepEqual(await log(), [], 'the blocker never saw it');
    // A selection inside a web component counts as text too.
    await reset();
    const note = await page.locator('#note').boundingBox();
    await page.mouse.click(note.x + 30, note.y + note.height / 2, { clickCount: 3 });
    await page.keyboard.press(`${mod}+c`);
    assert.equal((await clipboard()).trim(), 'Words in a component');

    // 3. Paste: text goes into the field past the blocker; an image, or a paste
    // with no field to land in, goes to the page.
    await reset();
    await page.locator('#box').click();
    await page.keyboard.press(`${mod}+v`);
    assert.equal(await page.locator('#box').inputValue(), 'before');
    assert.deepEqual(await log(), []);
    await page.locator('#board').click();
    await page.keyboard.press(`${mod}+v`);
    assert.deepEqual(await log(), ['paste text/plain']);
    await page.evaluate(async () => {
      log.length = 0;
      const canvas = Object.assign(document.createElement('canvas'), { width: 8, height: 8 });
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    });
    await page.locator('#box').click();
    await page.keyboard.press(`${mod}+v`);
    assert.deepEqual(await log(), ['paste Files'], 'a pasted screenshot reaches the upload handler');

    // 4. The picker reads text inside web components, without their CSS.
    await reset();
    await page.mouse.move(note.x + 30, note.y + note.height / 2);
    await tell('start-picker');
    await page.mouse.move(note.x + 32, note.y + note.height / 2);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await until(async () => (await clipboard()) === 'Words in a component', 'picker in a web component');

    // 5. Overlays under a strict CSP with Trusted Types.
    await open('/strict');
    const strict = await page.locator('#text').boundingBox();
    await tell('start-picker');
    await page.mouse.move(strict.x + 20, strict.y + strict.height / 2);
    await page.mouse.click(strict.x + 20, strict.y + strict.height / 2);
    await until(async () => (await clipboard()) === 'Strict policy text', 'picker under a strict CSP');

    // 6. Read area over a modal dialog: the selector is on top and takes the drag.
    await open('/dialog');
    await tell('start-area');
    const inside = await page.locator('#inside').boundingBox();
    assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).style.cursor, [inside.x + 20, inside.y + 10]), 'crosshair');
    await page.mouse.move(inside.x - 8, inside.y - 8);
    await page.mouse.down();
    await page.mouse.move(inside.x + 260, inside.y + 34, { steps: 5 });
    await page.mouse.up();
    await until(async () => /Inside the dialog 4821/.test(await clipboard()), 'area over a dialog');

    // 7. Read area on a page magnified by pinching.
    await open('/zoom');
    const cdp = await context.newCDPSession(page);
    // Linux has no touch screen to pinch, so fall back to a touchpad. The page
    // hears about the new scale a little after the gesture ends.
    for (const gestureSourceType of ['touch', 'mouse']) {
      await cdp.send('Input.synthesizePinchGesture', { x: 640, y: 390, scaleFactor: 2.5, gestureSourceType });
      if (await page.waitForFunction(() => visualViewport.scale > 1.5, null, { timeout: 3000 }).then(() => true, () => false)) break;
    }
    const view = await page.evaluate(() => ({ scale: visualViewport.scale, left: visualViewport.offsetLeft, top: visualViewport.offsetTop }));
    assert.ok(view.scale > 1.5, `pinched to ${view.scale}`);
    await tell('start-area');
    // DevTools' mouse input is offset by the zoomed view but not scaled by it.
    const at = (x, y) => [x - view.left, y - view.top];
    await page.mouse.move(...at(552, 374));
    await page.mouse.down();
    await page.mouse.move(...at(720, 404), { steps: 5 });
    await page.mouse.up();
    await until(async () => /^Zoomed words 7305$/.test(await clipboard()), 'area on a pinch-zoomed page');

    assert.deepEqual(errors, []);
    console.log('Sites passed: page drag and drop, app copy and image paste left to the page, text still unblocked, web components, strict CSP, modal dialogs, pinch zoom.');
  } finally {
    await context.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });

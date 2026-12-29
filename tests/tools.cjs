// v2.1 page tools in real Chrome: plain-text paste, invisible-selection reveal,
// Copy as Markdown (menu and picker), the OCR area selector and image pixels.
const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const { serve, pageScripts } = require('./helpers.cjs');
const PORT = 8773;
const OTHER = 8774; // A second origin, for a cross-origin (tainted) image.
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const chromeMock = `window.__sent=[];window.chrome={runtime:{sendMessage:async m=>{window.__sent.push(m);},onMessage:{addListener(fn){window.__onMessage=fn;}}},
  storage:{local:{get:async()=>(window.__initial||{})},onChanged:{addListener(fn){window.updateCopycat=fn;}}}};`;
const send = (page, message) => page.evaluate(message => new Promise(resolve => window.__onMessage(message, {}, resolve)), message);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8DAAMIM/4EAAB/uBfsL2WiLAAAAAElFTkSuQmCC', 'base64');
(async () => {
  const other = await serve(OTHER, {});
  const server = await serve(PORT, {
    '/': `<!doctype html><title>Tools</title>
      <style>.ghost::selection{background:transparent}</style>
      <div id="rich" contenteditable="true" style="min-height:40px"></div>
      <textarea id="plainfield"></textarea>
      <p class="ghost" id="ghost">You cannot see this selection.</p>
      <article id="article"><h2>Title</h2><p>Some <b>bold</b> text with <a href="/x">a link</a>.</p><ul><li>one</li><li>two</li></ul></article>
      <img id="local" src="/dot.png" width="40" height="40"><img id="remote" src="http://127.0.0.1:${OTHER}/dot.png" width="40" height="40">`,
    '/plain-page': `<!doctype html><p id="normal">Normal selection.</p>`
  });
  // serve() only knows HTML routes and editor bundles; add the PNG on both servers.
  for (const s of [server, other]) {
    const original = s.listeners('request')[0];
    s.removeAllListeners('request');
    s.on('request', (req, res) => {
      if (req.url === '/dot.png') { res.writeHead(200, { 'content-type': 'image/png' }); res.end(png); return; }
      original(req, res);
    });
  }
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `http://localhost:${PORT}` });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript({ content: chromeMock + pageScripts({ bridgeFirst: false }) });
    await page.goto(`http://localhost:${PORT}/`);
    await page.waitForFunction(() => document.getElementById('local').complete);

    // 1. Plain-text paste: off by default, then strips formatting in rich fields only.
    const richClipboard = () => page.evaluate(() => navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob(['<b style="color:red">Bold</b> <a href="https://x.test">link</a>'], { type: 'text/html' }),
      'text/plain': new Blob(['Bold link'], { type: 'text/plain' })
    })]));
    await richClipboard();
    await page.locator('#rich').focus();
    await page.keyboard.press(`${mod}+v`);
    assert.match(await page.locator('#rich').innerHTML(), /<b|<a/, 'formatting kept while the switch is off');
    await page.evaluate(() => { document.getElementById('rich').innerHTML = ''; window.updateCopycat({ plain: { newValue: true } }, 'local'); });
    await page.locator('#rich').focus();
    await page.keyboard.press(`${mod}+v`);
    assert.equal(await page.locator('#rich').innerHTML(), 'Bold link');
    await page.keyboard.press(`${mod}+z`);
    assert.equal(await page.locator('#rich').innerText(), '', 'plain paste is undoable');
    await page.locator('#plainfield').focus();
    await page.keyboard.press(`${mod}+v`);
    assert.equal(await page.locator('#plainfield').inputValue(), 'Bold link');

    // 2. Invisible selection: the reveal style is added only where a page hides it.
    assert.equal(await page.evaluate(() => window.__copycatTest.revealActive()), false);
    await page.locator('#ghost').selectText();
    await page.waitForFunction(() => window.__copycatTest.revealActive());
    assert.equal(await page.locator('#ghost').evaluate(el => getComputedStyle(el, '::selection').backgroundColor) !== 'rgba(0, 0, 0, 0)', true);
    const stats = await send(page, { type: 'copycat-stats' });
    assert.equal(stats.blockers.hiddenSelection, 1);
    const normal = await context.newPage();
    await normal.addInitScript({ content: chromeMock + pageScripts({ bridgeFirst: false }) });
    await normal.goto(`http://localhost:${PORT}/plain-page`);
    await normal.locator('#normal').selectText();
    await normal.waitForTimeout(100);
    assert.equal(await normal.evaluate(() => window.__copycatTest.revealActive()), false, 'pages without the trick are untouched');
    await normal.close();

    // 3. Copy as Markdown from the menu (selection) and from the picker (M).
    await page.evaluate(() => {
      const range = document.createRange(); range.selectNodeContents(document.getElementById('article'));
      getSelection().removeAllRanges(); getSelection().addRange(range);
    });
    assert.equal((await send(page, { type: 'copy-markdown' })).ok, true);
    const md = `## Title\n\nSome **bold** text with [a link](http://localhost:${PORT}/x).\n\n- one\n- two`;
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), md);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    const article = await page.locator('#article h2').boundingBox();
    await page.mouse.move(article.x + 5, article.y + 5);
    await send(page, { type: 'start-picker' });
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('m');
    await page.waitForFunction(text => navigator.clipboard.readText().then(value => value === text), md);

    // 4. Area selector: drag reports the rectangle (in CSS pixels) for the screenshot.
    await send(page, { type: 'start-area' });
    await page.mouse.move(30, 40);
    await page.mouse.down();
    await page.mouse.move(230, 140, { steps: 4 });
    await page.mouse.up();
    await page.waitForFunction(() => window.__sent.some(m => m.type === 'ocr-area'));
    const request = await page.evaluate(() => window.__sent.find(m => m.type === 'ocr-area'));
    assert.deepEqual(request.rect, { x: 30, y: 40, width: 200, height: 100 });
    assert.equal(request.width, 1280);
    // A click without dragging cancels.
    await send(page, { type: 'start-area' });
    await page.mouse.click(50, 50);
    assert.equal(await page.evaluate(() => window.__sent.filter(m => m.type === 'ocr-area').length), 1);
    // Dragging past the window's edge stops at the edge.
    await send(page, { type: 'start-area' });
    await page.mouse.move(230, 140);
    await page.mouse.down();
    await page.mouse.move(-50, -30, { steps: 4 });
    await page.mouse.up();
    await page.waitForFunction(() => window.__sent.filter(m => m.type === 'ocr-area').length === 2);
    assert.deepEqual((await page.evaluate(() => window.__sent.filter(m => m.type === 'ocr-area')[1])).rect, { x: 0, y: 0, width: 230, height: 140 });
    // By keyboard: arrows place and move a box, Shift resizes it, Enter reads it.
    await send(page, { type: 'start-area' });
    await page.keyboard.press('Enter'); // Nothing chosen yet.
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowUp', 'Shift+ArrowRight', 'Shift+ArrowUp']) await page.keyboard.press(key);
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))); // Faked: ignored.
    assert.equal(await page.evaluate(() => [...document.documentElement.children].some(e => e.style.cursor === 'crosshair')), true, 'a faked Enter leaves the selector open');
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50)))));
    assert.equal(await page.evaluate(() => window.__sent.filter(m => m.type === 'ocr-area').length), 2);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__sent.filter(m => m.type === 'ocr-area').length === 3);
    assert.deepEqual((await page.evaluate(() => window.__sent.filter(m => m.type === 'ocr-area')[2])).rect, { x: 490, y: 290, width: 330, height: 110 });
    // Starting the picker closes an open area selector.
    await send(page, { type: 'start-area' });
    await send(page, { type: 'start-picker' });
    assert.equal(await page.evaluate(() => [...document.documentElement.children].some(e => e.style.cursor === 'crosshair')), false, 'area selector closed');
    assert.equal(await page.evaluate(() => window.__copycatTest.pickerActive()), true);
    await page.keyboard.press('Escape');

    // 5. Image pixels: same-origin images give their pixels; cross-origin ones give a rectangle.
    const local = await page.evaluate(() => window.__copycatTest.imageForOcr(document.getElementById('local')));
    assert.match(local.image, /^data:image\/png;base64,/);
    const remote = await page.evaluate(() => window.__copycatTest.imageForOcr(document.getElementById('remote')));
    assert.equal(remote.image, undefined);
    assert.equal(remote.rect.width, 40);

    // 5a. Only your own drag counts, not one the page fakes.
    await send(page, { type: 'start-area' });
    const asked = await page.evaluate(() => {
      const host = [...document.documentElement.children].find(e => e.style.cursor === 'crosshair');
      const before = window.__sent.length;
      for (const [type, at] of [['pointerdown', 10], ['pointermove', 200], ['pointerup', 200]]) host.dispatchEvent(new PointerEvent(type, { clientX: at, clientY: at, bubbles: true }));
      return new Promise(resolve => setTimeout(() => resolve(window.__sent.length - before), 150));
    });
    assert.equal(asked, 0);
    await page.keyboard.press('Escape');
    // 5b. Bare text in a web component.
    assert.equal(await page.evaluate(() => { const e = document.createElement('div'); e.attachShadow({ mode: 'open' }).append('Visible words'); document.body.append(e); const text = window.__copycatTest.textOf(e); e.remove(); return text; }), 'Visible words');

    // 6. Which ::selection colours count as invisible: only see-through ones.
    const hiddenWith = async css => page.evaluate(css => {
      const style = document.createElement('style'); style.textContent = `#rich::selection{${css}}`; document.head.append(style);
      const count = window.__copycatTest.hiddenSelectionRules(); style.remove(); return count - window.__copycatTest.hiddenSelectionRules();
    }, css);
    for (const css of ['background:transparent', 'background:rgba(255,255,0,0)', 'background:rgb(0 0 0 / 0%)', 'color:#0000']) assert.equal(await hiddenWith(css), 1, css);
    for (const css of ['background:yellow', 'background:rgb(255,255,0)', 'color:rgb(0,0,0)', 'background:rgba(0,0,0,.5)', 'background:#100']) assert.equal(await hiddenWith(css), 0, css);
    // A rule added later to a style sheet that was already there is noticed.
    const late = await context.newPage();
    await late.addInitScript({ content: chromeMock + pageScripts({ bridgeFirst: false }) });
    await late.goto(`http://localhost:${PORT}/plain-page`);
    await late.evaluate(() => document.head.append(document.createElement('style')));
    await late.locator('#normal').click({ clickCount: 3 });
    assert.equal(await late.evaluate(() => window.__copycatTest.revealActive()), false);
    await late.evaluate(() => { getSelection().removeAllRanges(); document.styleSheets[0].insertRule('::selection{background:transparent}'); });
    await late.locator('#normal').click({ clickCount: 3 });
    await late.waitForFunction(() => window.__copycatTest.revealActive());

    assert.deepEqual(errors, []);
    console.log('Tools passed: plain-text paste (rich only, undoable, off by default), invisible-selection reveal (only where hidden), Copy as Markdown (menu and picker), area selector, image pixels vs. cross-origin fallback.');
  } finally { await browser?.close(); server.close(); other.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

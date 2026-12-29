// v2 features in real Chrome: layered selection CSS, autofill unlock, blocker
// detection, plain-text/element copy, the picker and CodeMirror 6 / Monaco paste.
const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const { serve, pages, pageScripts } = require('./helpers.cjs');
const PORT = 8771;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const chromeMock = `window.chrome={runtime:{sendMessage:async()=>{},onMessage:{addListener(fn){window.__onMessage=fn;}}},
  storage:{local:{get:async()=>(window.__initial||{})},onChanged:{addListener(fn){window.updateCopycat=fn;}}}};`;
const send = (page, message) => page.evaluate(message => new Promise(resolve => window.__onMessage(message, {}, resolve)), message);
(async () => {
  const server = await serve(PORT, {
    '/': `<!doctype html><title>Features</title>
      <style>.hard{user-select:none!important;-webkit-user-select:none!important}.cm-editor .gutter{user-select:none}
      #wrap{position:relative;width:400px}#overlay{position:absolute;inset:0}#pseudo::before{content:"Secret code 42"}</style>
      <p class="hard" id="hard">Important-blocked text</p>
      <div class="cm-editor"><div class="gutter" id="gutter">1</div></div>
      <form autocomplete="off"><input id="user" autocomplete="off"><input id="name" autocomplete="name"></form>
      <div id="wrap"><p id="covered">Text behind a glass overlay.</p><div id="overlay"></div></div>
      <p id="pseudo"></p>
      <p id="messy">Zero​width&nbsp;and   trailing   </p>
      <div oncontextmenu="return false">inline</div>
      <button id="copy-plain" onmousedown="event.preventDefault()">plain</button><button id="copy-element">element</button>
      <script>document.addEventListener('copy',e=>e.preventDefault());document.addEventListener('paste',e=>e.preventDefault());
      document.getElementById('copy-plain').onclick=()=>window.__onMessage({type:'copy-plain'},{},r=>window.done=r);
      document.getElementById('copy-element').onclick=()=>window.__onMessage({type:'copy-element'},{},r=>window.done=r);</script>`,
    '/keys': `<!doctype html><title>Keys</title><style>@media all{@layer x{.a{user-select:none}}}p,li{margin:0}</style>
      <section><p id="first">First block</p><p style="display:none">hidden</p><p id="second">Second block</p></section>
      <ul id="list"><li>One</li><li>Two</li></ul><form><input id="mine" autocomplete="off"><input id="gone" autocomplete="off"></form>
      <script>const same=()=>{};for(let i=0;i<3;i++)document.addEventListener('copy',same);document.addEventListener('copy',same,true);
      const paste=()=>{};document.addEventListener('paste',paste);document.removeEventListener('paste',paste);
      const stop=new AbortController();document.addEventListener('cut',()=>{},{signal:stop.signal});stop.abort();
      addEventListener('contextmenu',()=>{});</script>`,
    '/cm6': pages.cm6(true),
    '/monaco': pages.monaco(true)
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `http://localhost:${PORT}` });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Content first so its own listeners are not counted as page listeners
    // (in Chrome they live in a separate isolated world).
    await page.addInitScript({ content: chromeMock + pageScripts({ bridgeFirst: false }) });
    await page.goto(`http://localhost:${PORT}/`);
    // Plain evaluate (not waitForFunction): Playwright's injected helpers add
    // their own contextmenu listener, which would skew the blocker count.
    while (!(await page.evaluate(() => Boolean(window.updateCopycat)))) await new Promise(r => setTimeout(r, 20));
    const userSelect = id => page.locator(id).evaluate(el => getComputedStyle(el).userSelect);

    // 13. Restrictions the page set up (checked before Playwright's own click
    // helpers add listeners to the page).
    const found = await page.evaluate(() => window.__copycatTest.blockers());
    assert.deepEqual(found.listeners, { copy: 1, paste: 1 });
    assert.equal(found.inline, 1);
    assert.ok(found.css >= 1, 'user-select: none rules are found');
    assert.equal(found.autocomplete, 2);

    // 12. Lazy, layered CSS: nothing until a press on unselectable text, then
    // it beats page !important while editors keep their own values.
    assert.equal(await page.evaluate(() => window.__copycatTest.selectionActive()), false);
    await page.locator('#messy').click();
    assert.equal(await page.evaluate(() => window.__copycatTest.selectionActive()), false, 'ordinary text does not trigger it');
    await page.locator('#hard').click();
    assert.equal(await page.evaluate(() => window.__copycatTest.selectionActive()), true);
    assert.equal(await userSelect('#hard'), 'text');
    assert.equal(await userSelect('#gutter'), 'none');

    // 6. Autofill unlock: off by default, live toggle, dynamic fields, restore.
    assert.equal(await page.locator('#user').getAttribute('autocomplete'), 'off');
    await page.evaluate(() => window.updateCopycat({ autofill: { newValue: true } }, 'local'));
    assert.equal(await page.locator('#user').getAttribute('autocomplete'), null);
    assert.equal(await page.locator('form').getAttribute('autocomplete'), null);
    assert.equal(await page.locator('#name').getAttribute('autocomplete'), 'name');
    // A field taken out of the page gets its setting back.
    assert.equal(await page.evaluate(async () => { const i = document.createElement('input'); i.setAttribute('autocomplete', 'off'); document.body.append(i); await new Promise(r => setTimeout(r)); const unlocked = !i.hasAttribute('autocomplete'); i.remove(); await new Promise(r => setTimeout(r)); return unlocked && i.getAttribute('autocomplete'); }), 'off');
    await page.evaluate(() => { const i = document.createElement('input'); i.id = 'late'; i.setAttribute('autocomplete', 'off'); document.body.append(i); });
    await page.waitForFunction(() => !document.getElementById('late').hasAttribute('autocomplete'));
    await page.evaluate(() => window.updateCopycat({ autofill: { newValue: false } }, 'local'));
    assert.equal(await page.locator('#user').getAttribute('autocomplete'), 'off');

    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    // 4. Copy as plain text: invisible characters removed, page copy blockers bypassed.
    await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('messy')); getSelection().removeAllRanges(); getSelection().addRange(r); });
    await page.locator('#copy-plain').click();
    await page.waitForFunction(() => window.done);
    assert.equal(await clipboard(), 'Zerowidth and trailing');
    // 5. Copy text from here: right-click lands on the overlay; text behind it is copied.
    await page.evaluate(() => { window.done = null; getSelection().removeAllRanges(); });
    await page.locator('#covered').click({ button: 'right', force: true });
    await page.locator('#copy-element').click();
    await page.waitForFunction(() => window.done);
    assert.equal(await clipboard(), 'Text behind a glass overlay.');
    // 5. Picker: skips the transparent overlay, arrow keys resize, click copies.
    await send(page, { type: 'start-picker' });
    const box = await page.locator('#covered').boundingBox();
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowDown');
    await page.mouse.click(box.x + 20, box.y + box.height / 2);
    await page.waitForFunction(async () => (await navigator.clipboard.readText()) === 'Text behind a glass overlay.');
    // Pseudo-element text when nothing else renders.
    await send(page, { type: 'start-picker' });
    const pseudo = await page.locator('#pseudo').boundingBox();
    await page.mouse.move(pseudo.x + 5, pseudo.y + pseudo.height / 2);
    await page.mouse.click(pseudo.x + 5, pseudo.y + pseudo.height / 2);
    await page.waitForFunction(async () => (await navigator.clipboard.readText()) === 'Secret code 42');
    // Escape cancels without copying.
    await send(page, { type: 'start-picker' });
    assert.equal(await page.evaluate(() => window.__copycatTest.pickerActive()), true);
    await page.evaluate(() => navigator.clipboard.writeText('unchanged'));
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.__copycatTest.pickerActive()), false);
    assert.equal(await clipboard(), 'unchanged');
    // Enter copies the highlighted element; the picker starts under the pointer.
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await send(page, { type: 'start-picker' });
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => window.__copycatTest.pickerActive()), false);
    await page.waitForFunction(async () => (await navigator.clipboard.readText()) === 'Text behind a glass overlay.');
    // Shift+click collects blocks (in page order, toggling off a repeat); a plain click copies them all.
    await send(page, { type: 'start-picker' });
    await page.mouse.move(pseudo.x + 5, pseudo.y + pseudo.height / 2);
    await page.keyboard.down('Shift');
    await page.mouse.click(pseudo.x + 5, pseudo.y + pseudo.height / 2);
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.mouse.click(box.x + 20, box.y + box.height / 2);
    await page.mouse.click(box.x + 20, box.y + box.height / 2);
    await page.mouse.click(box.x + 20, box.y + box.height / 2);
    await page.keyboard.up('Shift');
    assert.equal(await page.evaluate(() => window.__copycatTest.pickerActive()), true);
    await page.mouse.click(box.x + 20, box.y + box.height / 2);
    await page.waitForFunction(async () => (await navigator.clipboard.readText()) === 'Text behind a glass overlay.\n\nSecret code 42');
    // Read area while the picker is open closes the picker and shows the area selector.
    await page.evaluate(() => window.__copycatTest.startPicker());
    assert.equal(await page.evaluate(() => window.__copycatTest.startArea()), true);
    assert.equal(await page.evaluate(() => window.__copycatTest.pickerActive()), false, 'picker closed for the area selector');
    await page.evaluate(() => window.__copycatTest.stopArea());

    // Counts: a listener registered twice is one, removed ones are none, and
    // no-select rules inside @media and @layer are found.
    const keys = await context.newPage();
    keys.on('pageerror', error => errors.push(error.message));
    await keys.addInitScript({ content: chromeMock + pageScripts({ bridgeFirst: false }) });
    await keys.goto(`http://localhost:${PORT}/keys`);
    while (!(await keys.evaluate(() => Boolean(window.updateCopycat)))) await new Promise(r => setTimeout(r, 20));
    const counted = await keys.evaluate(() => window.__copycatTest.blockers());
    assert.deepEqual(counted.listeners, { copy: 2, menu: 1 });
    assert.equal(counted.css, 1);
    // Autofill off again: a value the page set meanwhile stays, and fields it
    // removed are let go.
    await keys.evaluate(() => window.updateCopycat({ autofill: { newValue: true } }, 'local'));
    await keys.evaluate(() => { document.getElementById('mine').setAttribute('autocomplete', 'email'); document.getElementById('gone').remove(); });
    assert.equal((await keys.evaluate(() => new Promise(r => setTimeout(() => r(window.__copycatTest.blockers()), 20)))).autocomplete, 1);
    await keys.evaluate(() => window.updateCopycat({ autofill: { newValue: false } }, 'local'));
    assert.equal(await keys.locator('#mine').getAttribute('autocomplete'), 'email');
    // The picker by keyboard: across, out of a parent, into a child.
    const pickBy = async (...presses) => {
      await keys.evaluate(() => navigator.clipboard.writeText(''));
      const at = await keys.locator('#first').boundingBox();
      await keys.mouse.move(at.x + 5, at.y + 5);
      await send(keys, { type: 'start-picker' });
      for (const key of presses) await keys.keyboard.press(key);
      await keys.keyboard.press('Enter');
      await keys.waitForFunction(async () => (await navigator.clipboard.readText()) !== '');
      return keys.evaluate(() => navigator.clipboard.readText());
    };
    assert.equal(await pickBy('ArrowRight'), 'Second block', 'skips the hidden block');
    assert.equal(await pickBy('ArrowRight', 'ArrowLeft'), 'First block');
    assert.match(await pickBy('ArrowRight', 'ArrowRight'), /One\nTwo/);
    assert.equal(await pickBy('ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowRight'), 'Two');
    // Keys and mouse moves the page fakes don't count.
    await send(keys, { type: 'start-picker' });
    await keys.evaluate(() => { for (const key of ['Enter', 'm', 'Escape']) window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); window.dispatchEvent(new MouseEvent('mousemove', { clientX: 1, clientY: 1 })); });
    assert.equal(await keys.evaluate(() => window.__copycatTest.pickerActive()), true);
    await keys.keyboard.press('Escape');
    // "Copy text from here" says when it was the copying that failed.
    await keys.locator('#first').click({ button: 'right' });
    const said = await keys.evaluate(async () => {
      document.execCommand = () => false; navigator.clipboard.writeText = async () => { throw Error('denied'); };
      const words = []; const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (init) { const root = attach.call(this, init); queueMicrotask(() => words.push(root.textContent)); return root; };
      await new Promise(resolve => window.__onMessage({ type: 'copy-element' }, {}, resolve));
      return words.at(-1);
    });
    assert.equal(said, 'Copy failed. Try again.');
    await keys.close();
    await page.bringToFront();

    // 1. CodeMirror 6 paste through a page blocker, with undo and read-only.
    const sentence = 'Symmetric encryption is fast and efficient for large data but suffers from difficult secure key distribution and poor scalability for many users.';
    const cm6 = await context.newPage();
    cm6.on('pageerror', error => errors.push(error.message));
    await cm6.addInitScript({ content: chromeMock + pageScripts() });
    await cm6.goto(`http://localhost:${PORT}/cm6`);
    await cm6.waitForFunction(() => window.view);
    await cm6.evaluate(text => navigator.clipboard.writeText(text), sentence);
    await cm6.evaluate(() => { view.dispatch({ changes: { from: 0, insert: 'before OLD after' }, selection: { anchor: 7, head: 10 } }); view.focus(); });
    await cm6.keyboard.press(`${mod}+v`);
    await cm6.waitForFunction(text => view.state.doc.toString() === `before ${text} after`, sentence);
    await cm6.evaluate(() => CM.undo(view));
    assert.equal(await cm6.evaluate(() => view.state.doc.toString()), 'before OLD after');

    // Real Monaco (AMD build) paste through a page blocker.
    const monaco = await context.newPage();
    await monaco.addInitScript({ content: chromeMock + pageScripts() });
    await monaco.goto(`http://localhost:${PORT}/monaco`);
    await monaco.waitForFunction(() => window.ed, null, { timeout: 20000 });
    await monaco.evaluate(text => navigator.clipboard.writeText(text), sentence);
    await monaco.evaluate(() => ed.focus());
    await monaco.keyboard.press(`${mod}+v`);
    await monaco.waitForFunction(text => ed.getValue() === text, sentence);
    await monaco.evaluate(() => ed.trigger('test', 'undo'));
    assert.equal(await monaco.evaluate(() => ed.getValue()), '');
    await monaco.evaluate(() => { ed.updateOptions({ readOnly: true }); ed.focus(); });
    await monaco.keyboard.press(`${mod}+v`);
    await monaco.waitForTimeout(100);
    assert.equal(await monaco.evaluate(() => ed.getValue()), '');

    assert.deepEqual(errors, []);
    console.log('Features passed: layered CSS, blocker detection, autofill unlock, plain/element copy, picker (overlay, resize, pseudo, cancel, Enter, multi-block), CodeMirror 6 and real Monaco paste.');
  } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

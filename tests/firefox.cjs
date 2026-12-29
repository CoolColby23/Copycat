// Firefox typing engine: runs the real background script with no
// chrome.debugger (as in Firefox) against real Firefox pages. Content scripts
// and the editor bridge are injected; extension messaging is emulated, with
// frameId routing to the matching frame. Insertion, focus and editors are real.
const { firefox } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { serve, pages, pageScripts } = require('./helpers.cjs');

const event = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); }, removeListener() {}, fire(...a) { this.listeners.forEach(fn => fn(...a)); } });
const PORT = 8776;
const plain = `<!doctype html><title>Fields</title>
  <textarea id="area"></textarea><textarea id="other"></textarea>
  <input id="line" type="text"><input id="secret" type="password">
  <div id="rich" contenteditable="true" style="min-height:40px"></div>
  <iframe id="frame" srcdoc="<textarea id='inner'></textarea>"></iframe>
  <script>window.trusted=[];document.getElementById('area').addEventListener('input',e=>trusted.push(e.isTrusted));</script>`;
const aceHtml = `<!doctype html><title>Ace</title><div id="ace" style="width:800px;height:240px"></div><script src="/ace.js"></script>
  <script>window.editor=ace.edit('ace');editor.session.setUseWorker(false);editor.session.setMode('ace/mode/javascript');</script>`;

(async () => {
  const server = await serve(PORT, { '/restricted': fs.readFileSync('tests/restricted.html', 'utf8'), '/': plain, '/cm5': pages.cm5(false), '/cm6': pages.cm6(false), '/monaco': pages.monaco(false), '/ace': aceHtml, '/ace/mode-javascript.js': '' });
  const browser = await firefox.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => {
      window.chrome = {
        runtime: { onMessage: { addListener(fn) { window.__listen = fn; } }, sendMessage: () => Promise.resolve() },
        storage: { local: { get: async d => d || {} }, onChanged: { addListener() {} } }
      };
      window.browser = { runtime: { getFrameId: () => window.__frameId ?? 0 } };
    });
    await page.addInitScript({ content: pageScripts() });

    // Emulated extension messaging: no frameId reaches every frame and the first answer wins.
    const deliver = async (frame, message) => frame.evaluate(m => new Promise(resolve => {
      if (!window.__listen) return resolve(undefined);
      const async = window.__listen(m, {}, resolve);
      if (async !== true) setTimeout(() => resolve(undefined), 0);
    }), message);
    const sendMessage = async (tabId, message, options) => {
      const frames = page.frames();
      if (options && options.frameId !== undefined) return deliver(frames[options.frameId], message);
      for (const frame of frames) {
        const answer = await deliver(frame, message);
        if (answer !== undefined) return answer;
      }
      return undefined;
    };
    const numberFrames = async () => { const frames = page.frames(); for (let i = 0; i < frames.length; i++) await frames[i].evaluate(n => { window.__frameId = n; }, i); };

    const stored = { typing: { cps: 0, countdown: 0, exact: true } };
    const chrome = {
      runtime: { id: 'test', getURL: p => `moz-extension://test/${p}`, onMessage: event(), onConnect: event(), onInstalled: event() },
      storage: { local: { get: async () => JSON.parse(JSON.stringify(stored)), set: async c => Object.assign(stored, c) } },
      tabs: { get: async () => ({ id: 1, active: true, url: page.url() }), sendMessage, onActivated: event(), onUpdated: event(), onRemoved: event() },
      action: { setBadgeText: async () => {}, setIcon: async () => {} },
      commands: { onCommand: event() }
      // No chrome.debugger: this is the Firefox path.
    };
    const context = vm.createContext({ chrome, URL, setTimeout: (fn, ms) => ms > 60000 ? setTimeout(fn, ms).unref() : setTimeout(fn, ms), clearTimeout, setInterval: (...a) => setInterval(...a).unref(), clearInterval, console });
    vm.runInContext(fs.readFileSync('extension/settings.js', 'utf8'), context);
    vm.runInContext(fs.readFileSync('extension/background.js', 'utf8'), context);
    const message = msg => new Promise(resolve => chrome.runtime.onMessage.listeners[0](msg, { id: 'test', url: 'moz-extension://test/popup.html' }, resolve));
    const type = async (text, settle = s => s.state !== 'countdown' && s.state !== 'typing') => {
      const started = await message({ type: 'typing-start', tabId: 1, text });
      assert.equal(started.ok, true, started.message);
      for (let i = 0; i < 2000; i++) {
        const status = await message({ type: 'typing-status' });
        if (settle(status)) return status;
        await new Promise(r => setTimeout(r, 10));
      }
      throw Error('Typing did not finish');
    };

    // 0. Unblocking in Firefox: page listeners never see clipboard events, and
    // a real drag over user-select:none text selects it.
    await page.goto(`http://localhost:${PORT}/restricted`);
    await page.waitForFunction(() => document.readyState === 'complete');
    const events = () => page.locator('textarea').evaluate(el => { el.value ||= 'text'; el.select(); return ['copy', 'cut', 'paste', 'contextmenu', 'selectstart'].map(type => el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))); });
    // Right-click is off by default, so only the page's contextmenu blocker still runs.
    assert.deepEqual(await events(), [true, true, true, false, true]);
    const para = await page.locator('.blocked p').boundingBox();
    await page.mouse.move(para.x + 1, para.y + para.height / 2);
    await page.mouse.down();
    await page.mouse.move(para.x + para.width - 1, para.y + para.height / 2, { steps: 5 });
    await page.mouse.up();
    assert.equal(await page.locator('.blocked').evaluate(el => getComputedStyle(el).userSelect), 'text');
    assert.match(await page.evaluate(() => String(getSelection())), /curious cat/);

    await page.goto(`http://localhost:${PORT}/`);
    await numberFrames();

    // 1. Textarea: multi-line and Unicode, with trusted input events.
    await page.locator('#area').focus();
    const text = 'Héllo wörld 👋\nSecond line\twith a tab.';
    let done = await type(text);
    assert.equal(done.state, 'done', done.message);
    assert.equal(await page.locator('#area').inputValue(), text);
    assert.ok((await page.evaluate(() => window.trusted)).every(Boolean), 'input events are trusted');

    // 2. Single-line input drops line breaks; contenteditable keeps them.
    await page.locator('#line').focus();
    assert.equal((await type('one\ntwo')).state, 'done');
    assert.equal(await page.locator('#line').inputValue(), 'onetwo');
    await page.locator('#rich').focus();
    assert.equal((await type('rich text\nnext')).state, 'done');
    assert.match(await page.locator('#rich').innerText(), /rich text\s+next/);

    // 3. A field inside a frame: only that frame claims it, and inserts go there.
    await page.frameLocator('#frame').locator('#inner').focus();
    assert.equal((await type('inside the frame')).state, 'done');
    assert.equal(await page.frameLocator('#frame').locator('#inner').inputValue(), 'inside the frame');

    // 4. Password fields and a page with nothing focused are refused.
    await page.locator('#secret').focus();
    done = await type('nope');
    assert.equal(done.state, 'error');
    assert.match(done.message, /Click an editable text field/);
    assert.equal(await page.locator('#secret').inputValue(), '');

    // 5. Moving focus stops the run.
    stored.typing.cps = 20;
    await page.locator('#other').focus();
    const slow = type('x'.repeat(200), s => s.state === 'typing' && s.sent > 5);
    await slow;
    await page.locator('#area').focus();
    for (let i = 0; i < 200; i++) { const s = await message({ type: 'typing-status' }); if (s.state === 'error') { done = s; break; } await new Promise(r => setTimeout(r, 20)); }
    assert.equal(done.state, 'error');
    assert.match(done.message, /Focus moved/);
    const partial = (await page.locator('#other').inputValue()).length;
    assert.ok(partial > 0 && partial < 200, `stopped part-way (${partial})`);
    stored.typing.cps = 0;

    // 6. Exact mode in code editors goes through each editor's API: no auto-indent or auto-closing.
    const code = 'function f(a) {\n  return [a, "b"];\n}';
    await page.goto(`http://localhost:${PORT}/cm6`);
    await page.locator('.cm-content').click();
    assert.equal((await type(code)).state, 'done');
    assert.equal(await page.evaluate(() => window.view.state.doc.toString()), code);
    assert.equal((await message({ type: 'typing-status' })).state, 'done');

    await page.goto(`http://localhost:${PORT}/cm5`);
    await page.locator('.CodeMirror').click();
    assert.equal((await type(code)).state, 'done');
    assert.equal(await page.evaluate(() => window.cm.getValue()), code);

    await page.goto(`http://localhost:${PORT}/ace`);
    await page.locator('#ace').click();
    assert.equal((await type(code)).state, 'done');
    assert.equal(await page.evaluate(() => window.editor.getValue()), code);
    await page.evaluate(() => window.editor.undo());
    assert.equal(await page.evaluate(() => window.editor.getValue()).then(v => v.length < code.length), true, 'typing is undoable');

    // Monaco bundled without its global API (the usual ESM build): there is no
    // API to use, so the text goes in as ordinary typing instead of failing.
    await page.goto(`http://localhost:${PORT}/monaco`);
    await page.waitForFunction(() => window.ed, null, { timeout: 20000 });
    await page.evaluate(() => { ed.focus(); });
    done = await type(code);
    assert.equal(done.state, 'done', done.message);
    assert.equal(await page.evaluate(() => ed.getValue()), code, 'exact through the global API');
    await page.evaluate(() => { ed.setValue(''); delete window.monaco; ed.focus(); });
    done = await type('const ready = 1;');
    assert.equal(done.state, 'done', done.message);
    assert.equal(await page.evaluate(() => ed.getValue()), 'const ready = 1;');

    console.log('Firefox passed: unblocked clipboard events and selection CSS; typing into textarea (Unicode, trusted input), single-line input, contenteditable, same-origin frame, password refusal, focus-change stop, exact mode in CodeMirror 6, CodeMirror 5 and Ace.');
  } finally {
    await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exit(1); });

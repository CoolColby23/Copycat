// Typing into same-origin and cross-origin (out-of-process) frames, and exact
// typing in real CodeMirror 5, CodeMirror 6 and Monaco. chrome.debugger is
// emulated over a raw DevTools connection, so flattened frame sessions
// (sessionId) behave as they do for the extension.
const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { serve, pages } = require('./helpers.cjs');
const PORT = 8772, DEBUG_PORT = 9339;
const event = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); }, removeListener(fn) { this.listeners = this.listeners.filter(l => l !== fn); }, fire(...a) { this.listeners.slice().forEach(fn => fn(...a)); } });
const code = 'function f(x) {\n  if (x) {\n    return [x, "y"];\n  }\n}';

async function rawCdp() {
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)).json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const events = event();
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id); pending.delete(message.id);
      message.error ? reject(Error(message.error.message)) : resolve(message.result);
    } else if (message.method) events.fire(message);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  return { send, events, close: () => ws.close() };
}

(async () => {
  const server = await serve(PORT, {
    '/': `<!doctype html><title>frames</title><textarea id="top"></textarea>
      <iframe id="same" src="/inner" width="400" height="120"></iframe>
      <iframe id="cross" src="http://127.0.0.1:${PORT}/inner" width="400" height="120"></iframe>`,
    '/inner': `<!doctype html><textarea id="field"></textarea>`,
    '/cm5': pages.cm5(false), '/cm6': pages.cm6(false), '/monaco': pages.monaco(false)
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [`--remote-debugging-port=${DEBUG_PORT}`] });
  const cdp = await rawCdp();
  try {
    const page = await browser.newPage();
    await page.goto(`http://localhost:${PORT}/`);
    const { targetInfos } = await cdp.send('Target.getTargets');
    const pageTarget = targetInfos.find(t => t.type === 'page' && t.url.startsWith(`http://localhost:${PORT}`));
    assert.ok(targetInfos.some(t => t.type === 'iframe' && t.url.includes('127.0.0.1')), 'cross-origin frame runs out of process');

    let root = null;
    const stored = { typing: { cps: 100, countdown: 0, exact: true } };
    const chrome = {
      runtime: { id: 'test', getURL: p => 'chrome-extension://test/' + p, onMessage: event(), onConnect: event() },
      storage: { local: { get: async () => JSON.parse(JSON.stringify(stored)), set: async c => Object.assign(stored, c) } },
      tabs: { get: async () => ({ id: 1, active: true, url: page.url() }), onActivated: event(), onUpdated: event(), onRemoved: event() },
      commands: { onCommand: event() }, action: { setBadgeText: async () => {} },
      debugger: {
        onDetach: event(), onEvent: event(),
        attach: async () => { root = (await cdp.send('Target.attachToTarget', { targetId: pageTarget.targetId, flatten: true })).sessionId; },
        detach: async () => { await cdp.send('Target.detachFromTarget', { sessionId: root }); root = null; },
        sendCommand: (target, method, params) => cdp.send(method, params, target.sessionId || root)
      }
    };
    cdp.events.addListener(message => {
      if (!root || !message.sessionId) return;
      chrome.debugger.onEvent.fire({ tabId: 1, ...(message.sessionId === root ? {} : { sessionId: message.sessionId }) }, message.method, message.params);
    });
    const context = vm.createContext({ chrome, URL, Date, setTimeout: (fn, ms) => ms > 60000 ? setTimeout(fn, ms).unref() : setTimeout(fn, ms), clearTimeout, setInterval: (...a) => setInterval(...a).unref(), clearInterval });
    context.importScripts = file => vm.runInContext(fs.readFileSync('extension/' + file, 'utf8'), context);
    vm.runInContext(fs.readFileSync('extension/background.js', 'utf8'), context);
    const message = msg => new Promise(resolve => chrome.runtime.onMessage.listeners[0](msg, { id: 'test', url: 'chrome-extension://test/popup.html' }, resolve));
    const typeText = async text => {
      const started = await message({ type: 'typing-start', tabId: 1, text });
      assert.equal(started.ok, true, started.message);
      for (let i = 0; i < 2000; i++) {
        const s = await message({ type: 'typing-status' });
        if (['done', 'error', 'stopped'].includes(s.state)) return s;
        await new Promise(r => setTimeout(r, 10));
      }
      throw Error('typing did not finish');
    };

    // Same-origin frame: focus found by walking into contentDocument.
    await page.frameLocator('#same').locator('#field').focus();
    let result = await typeText('Hello same-origin frame');
    assert.equal(result.state, 'done', result.message);
    assert.equal(await page.frameLocator('#same').locator('#field').inputValue(), 'Hello same-origin frame');
    // Cross-origin frame: found through a flattened frame session.
    await page.frameLocator('#cross').locator('#field').focus();
    result = await typeText('Hello cross-origin frame\nline two');
    assert.equal(result.state, 'done', result.message);
    assert.equal(await page.frameLocator('#cross').locator('#field').inputValue(), 'Hello cross-origin frame\nline two');
    assert.equal(root, null, 'debugger detached');
    // Focus leaving the cross-origin field stops typing.
    await page.frameLocator('#cross').locator('#field').fill('');
    await page.frameLocator('#cross').locator('#field').focus();
    stored.typing = { cps: 20, countdown: 0, exact: true };
    await message({ type: 'typing-start', tabId: 1, text: 'z'.repeat(400) });
    await new Promise(r => setTimeout(r, 300));
    await page.locator('#top').focus();
    for (let i = 0; i < 500; i++) { const s = await message({ type: 'typing-status' }); if (s.state === 'error') { result = s; break; } await new Promise(r => setTimeout(r, 10)); }
    assert.equal(result.state, 'error');
    assert.match(result.message, /Focus moved/);
    // One step already in flight may land after focus moves (documented); at
    // 20 characters/second a step is a single character.
    assert.ok((await page.locator('#top').inputValue()).length <= 1, 'at most the in-flight step lands in the new field');
    stored.typing = { cps: 100, countdown: 0, exact: true };

    // Exact typing in real editors; options are restored afterwards.
    await page.goto(`http://localhost:${PORT}/cm5`);
    await page.evaluate(() => cm.focus());
    result = await typeText(code);
    assert.equal(result.state, 'done', result.message);
    assert.equal(await page.evaluate(() => cm.getValue()), code);
    assert.deepEqual(await page.evaluate(() => [cm.getOption('autoCloseBrackets'), cm.getOption('smartIndent')]), [true, true]);

    await page.goto(`http://localhost:${PORT}/cm6`);
    await page.waitForFunction(() => window.view);
    await page.evaluate(() => view.focus());
    result = await typeText(code);
    assert.equal(result.state, 'done', result.message);
    assert.equal(await page.evaluate(() => view.state.doc.toString()), code);
    // Without exact mode CodeMirror 6's closeBrackets/indentOnInput alter the text.
    stored.typing = { cps: 100, countdown: 0, exact: false };
    await page.evaluate(() => { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '' } }); view.focus(); });
    result = await typeText(code);
    assert.equal(result.state, 'done', result.message);
    assert.notEqual(await page.evaluate(() => view.state.doc.toString()), code);
    stored.typing = { cps: 100, countdown: 0, exact: true };

    await page.goto(`http://localhost:${PORT}/monaco`);
    await page.waitForFunction(() => window.ed, null, { timeout: 20000 });
    await page.evaluate(() => ed.focus());
    result = await typeText(code);
    assert.equal(result.state, 'done', result.message);
    assert.equal(await page.evaluate(() => ed.getValue()), code);
    assert.equal(await page.evaluate(() => ed.getRawOptions().autoIndent), 'full');
    // Options the page never set go back to Monaco's defaults.
    assert.deepEqual(await page.evaluate(() => { const id = monaco.editor.EditorOption; return [ed.getOption(id.autoClosingBrackets), ed.getOption(id.autoSurround), ed.getOption(id.suggestOnTriggerCharacters), ed.getOption(id.quickSuggestions).other, ed.getOption(id.acceptSuggestionOnEnter)]; }),
      ['languageDefined', 'languageDefined', true, 'on', 'on']);
    console.log('Typing editors passed: same-origin and cross-origin frames (with focus-change stop), exact typing in CodeMirror 5, CodeMirror 6 and Monaco with options restored.');
  } finally { cdp.close(); await browser.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

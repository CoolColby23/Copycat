'use strict';
// Chrome's service worker imports the settings model; Firefox's background
// page lists settings.js before this file in the manifest instead.
if (typeof importScripts === 'function') importScripts('settings.js');
const { normalize, setRule, supportedUrl, compareVersions } = CopycatSettings;
const MAX_CHARS = 20000;
let job = null;
let last = { state: 'idle', sent: 0, total: 0, message: 'Ready to type.' };
// Text of a run that failed or was stopped, so the popup can offer it back.
// In memory only, and dropped after a few minutes or when the next run starts.
const HOLD_MS = 5 * 60 * 1000;
let held = '';
let releaseHeld = () => {};
function holdText(text) {
  releaseHeld();
  held = text;
  void keepAlive(new Promise(resolve => {
    const timer = setTimeout(() => releaseHeld(), HOLD_MS);
    releaseHeld = () => { clearTimeout(timer); held = ''; releaseHeld = () => {}; resolve(); };
  })).then(notify);
}
const ports = new Set();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
// Browsers unload an idle background after about 30 seconds. Reading a large
// image or typing a long text can outlast that; any API call resets the clock.
function keepAlive(work) {
  const timer = setInterval(() => { chrome.runtime.getPlatformInfo?.()?.catch?.(() => {}); }, 20000);
  return work.finally(() => clearInterval(timer));
}

function status() {
  if (!job) return { ...last, held: Boolean(held) };
  const remaining = job.total - job.sent;
  const eta = job.cps ? Math.ceil(remaining / job.cps) : 0;
  return {
    state: job.state, sent: job.sent, total: job.total, tabId: job.tabId, cps: job.cps, eta,
    editor: job.editor || '',
    message: job.state === 'countdown'
      ? `Click the destination field. Starting in ${Math.max(0, Math.ceil((job.startsAt - Date.now()) / 1000))} seconds…`
      : `Typing ${job.sent} of ${job.total} characters…`
  };
}
// Live updates for open popups; replaces v1's 500 ms polling.
function notify() {
  const snapshot = status();
  for (const port of ports) { try { port.postMessage(snapshot); } catch { ports.delete(port); } }
}
function stop(reason = 'Typing stopped.') {
  if (job) { job.cancelled = true; job.reason = reason; notify(); }
}

// Split text into send units. Newlines are always their own unit (sent as Enter).
// Slow speeds send one character per tick; fast speeds batch characters so
// CDP round-trips stop being the bottleneck.
function units(text, cps) {
  const out = [];
  const size = cps === 0 ? 2000 : Math.max(1, Math.ceil(cps / 40));
  let buffer = [];
  const flush = () => { if (buffer.length) { out.push(buffer.join('')); buffer = []; } };
  for (const character of text) {
    if (character === '\n') { flush(); out.push('\n'); continue; }
    buffer.push(character);
    if (buffer.length >= size) flush();
  }
  flush();
  return out;
}

// Deepest focused element through open shadow roots and same-origin frames.
// A focused cross-origin frame stops the walk at its <iframe> element.
const DEEP_ACTIVE = `let e = document.activeElement;
  for (;;) {
    if (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
    else if ((e?.tagName === 'IFRAME' || e?.tagName === 'FRAME') && e.contentDocument?.activeElement) e = e.contentDocument.activeElement;
    else break;
  }`;
const FOCUS_EXPRESSION = `(() => { ${DEEP_ACTIVE}
  if (!document.hasFocus() || !e) return null;
  if ((e.tagName === 'IFRAME' || e.tagName === 'FRAME') && !e.contentDocument) return 'frame';
  if (e.disabled || e.readOnly || e.type === 'password') return null;
  if (e.isContentEditable || e.editContext || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && ['text','search','url','email','tel','number'].includes(e.type))) return e;
  return null; })()`;
// One round-trip per tick: is the original element still the focused one?
const SAME_FOCUS = `function() { ${DEEP_ACTIVE}
  return document.hasFocus() && e === this && !this.disabled && !this.readOnly; }`;
const CM6_VIEW = `const cm6 = node => { const root = node.closest?.('.cm-editor'); if (!root) return null;
  const content = root.querySelector('.cm-content'); const tile = content?.cmTile || root.cmTile;
  if (tile?.root?.view) return tile.root.view; const v = content?.cmView || root.cmView; return v?.rootView?.view || v?.view || null; };`;
// CodeMirror 5 and 6 exact mode insert through the editor API, bypassing
// keymaps and input handlers (Enter indentation, closeBrackets, indentOnInput,
// electric characters) while staying one undoable typing stream.
const API_INSERT = `function(text) {
  const cm5 = this.closest?.('.CodeMirror')?.CodeMirror;
  if (cm5) { if (cm5.getOption('readOnly')) return false; cm5.replaceSelection(text, 'end', '+input'); return true; }
  ${CM6_VIEW} const view = cm6(this);
  if (!view || view.state.readOnly) return false;
  view.dispatch(view.state.replaceSelection(text), { userEvent: 'input', scrollIntoView: true }); return true; }`;
// Exact mode: pause code-editor auto-indent and auto-closing while typing so
// the result matches the text, then restore the editor's own options.
const EXACT_EDITOR = `function(on) {
  const root = this.closest?.('.ace_editor, .CodeMirror, .cm-editor, .monaco-editor');
  if (!root) return '';
  if (root.matches('.cm-editor')) { ${CM6_VIEW} return cm6(this) ? 'CodeMirror 6' : ''; }
  const saved = root.__copycatSaved;
  if (root.env?.editor) {
    const ed = root.env.editor;
    if (on) { root.__copycatSaved = {b: ed.getBehavioursEnabled(), i: ed.getOption('enableAutoIndent')}; ed.setBehavioursEnabled(false); ed.setOption('enableAutoIndent', false); }
    else if (saved) { ed.setBehavioursEnabled(saved.b); ed.setOption('enableAutoIndent', saved.i); delete root.__copycatSaved; }
    return 'Ace';
  }
  if (root.CodeMirror) return root.CodeMirror.getOption('readOnly') ? '' : 'CodeMirror 5';
  const ed = window.monaco?.editor?.getEditors?.().find(item => item.getDomNode?.()?.contains(this));
  if (ed) {
    const keys = ['autoClosingBrackets', 'autoClosingQuotes', 'autoClosingOvertype', 'autoIndent', 'autoSurround', 'formatOnType', 'acceptSuggestionOnEnter', 'quickSuggestions', 'suggestOnTriggerCharacters'];
    if (on) { const raw = ed.getRawOptions(); root.__copycatSaved = Object.fromEntries(keys.map(k => [k, raw[k]]));
      ed.updateOptions({autoClosingBrackets:'never', autoClosingQuotes:'never', autoClosingOvertype:'never', autoIndent:'none', autoSurround:'never', formatOnType:false, acceptSuggestionOnEnter:'off', quickSuggestions:false, suggestOnTriggerCharacters:false}); }
    else if (saved) { ed.updateOptions(saved); /* undefined puts an option the page never set back to its default */ delete root.__copycatSaved; }
    return 'Monaco';
  }
  return '';
}`;

// Auto-attach to the tab's out-of-process frames (flattened sessions, Chrome 125+).
async function frameSessions(current) {
  const sessions = [];
  const listener = (source, method, params) => {
    if (source.tabId !== current.tabId || method !== 'Target.attachedToTarget') return;
    if (['iframe', 'page'].includes(params.targetInfo?.type)) {
      sessions.push(params.sessionId);
      // Nested cross-origin frames inside this frame.
      chrome.debugger.sendCommand({ tabId: current.tabId, sessionId: params.sessionId }, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
    }
  };
  chrome.debugger.onEvent.addListener(listener);
  try {
    await chrome.debugger.sendCommand({ tabId: current.tabId }, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await pause(150); // attachedToTarget events for existing frames arrive right after.
  } finally { chrome.debugger.onEvent.removeListener(listener); }
  return sessions;
}

// Firefox has no chrome.debugger. There the focused frame's content script
// claims the focused field and inserts each unit itself (execCommand, or the
// editor's own API through the page-world bridge in exact mode).
async function pageEngine(current) {
  const claim = await chrome.tabs.sendMessage(current.tabId, { type: 'typing-claim', exact: current.exact }).catch(() => null);
  if (!claim?.ok) throw Error('Click an editable text field in the page, then start again.');
  const to = { frameId: claim.frameId ?? 0 };
  current.editor = claim.editor || '';
  current.frame = to.frameId !== 0;
  return {
    async insert(unit) {
      const done = await chrome.tabs.sendMessage(current.tabId, { type: 'typing-insert', text: unit }, to).catch(() => null);
      if (!done?.ok) throw Error(done?.message || 'Focus moved to a different field. Typing stopped.');
    },
    release: () => chrome.tabs.sendMessage(current.tabId, { type: 'typing-release' }, to).catch(() => {})
  };
}

async function run(current, text) {
  const target = { tabId: current.tabId };
  const sendTo = (to, method, params) => chrome.debugger.sendCommand(to, method, params);
  const send = (method, params) => sendTo(target, method, params);
  let focusTarget = target; // The frame session that owns the focused element.
  const page = (method, params) => sendTo(focusTarget, method, params);
  let attached = false;
  let exactOn = false;
  let engine = null;
  try {
    while (Date.now() < current.startsAt && !current.cancelled) {
      const seconds = String(Math.max(1, Math.ceil((current.startsAt - Date.now()) / 1000)));
      if (seconds !== current.badge) {
        current.badge = seconds;
        notify();
        await chrome.action.setBadgeText({ tabId: current.tabId, text: seconds });
      }
      await pause(100);
    }
    if (current.cancelled) return;
    const tab = await chrome.tabs.get(current.tabId);
    if (!tab.active || tab.url !== current.url) throw Error('The destination tab changed. Start again.');
    if (!chrome.debugger) {
      engine = await pageEngine(current);
      current.state = 'typing';
      await chrome.action.setBadgeBackgroundColor?.({ tabId: current.tabId, color: '#ff7a45' });
      await chrome.action.setBadgeText({ tabId: current.tabId, text: 'TYPE' });
    } else {
      await chrome.debugger.attach(target, '1.3');
      attached = true;
      current.state = 'typing';
      await chrome.action.setBadgeBackgroundColor?.({ tabId: current.tabId, color: '#ff7a45' });
      await chrome.action.setBadgeText({ tabId: current.tabId, text: 'TYPE' });
      let focus = await send('Runtime.evaluate', { expression: FOCUS_EXPRESSION, returnByValue: false });
      if (focus.result?.value === 'frame') {
        // A cross-origin frame has focus: attach to frame targets and ask each one.
        for (const session of await frameSessions(current)) {
          const to = { tabId: current.tabId, sessionId: session };
          try {
            const found = await sendTo(to, 'Runtime.evaluate', { expression: FOCUS_EXPRESSION, returnByValue: false });
            if (found.result?.objectId) { focus = found; focusTarget = to; current.frame = true; break; }
          } catch { /* frame navigated away */ }
        }
      }
      current.focusId = focus.result?.objectId;
      if (!current.focusId) throw Error('Click an editable text field in the page, then start again.');
      if (current.exact) {
        const applied = await page('Runtime.callFunctionOn', { objectId: current.focusId, functionDeclaration: EXACT_EDITOR, arguments: [{ value: true }], returnByValue: true });
        current.editor = applied.result?.value || '';
        exactOn = Boolean(current.editor);
      }
    }
    current.editor ||= '';
    notify();
    const perChar = current.cps ? 1000 / current.cps : 0;
    let due = Date.now();
    for (const unit of units(text, current.cps)) {
      if (current.cancelled) break;
      if (engine) {
        // The content script checks focus itself before inserting.
        await engine.insert(unit);
      } else {
        // Check focus before every unit. An input already in flight may finish
        // during a focus change; subsequent input is stopped.
        const same = await page('Runtime.callFunctionOn', { objectId: current.focusId, functionDeclaration: SAME_FOCUS, returnByValue: true });
        if (!same.result?.value) throw Error('Focus moved to a different field. Typing stopped.');
        if (current.cancelled) break;
        if (current.editor.startsWith('CodeMirror')) {
          const done = await page('Runtime.callFunctionOn', { objectId: current.focusId, functionDeclaration: API_INSERT, arguments: [{ value: unit }], returnByValue: true });
          if (!done.result?.value) throw Error('The editor became read-only. Typing stopped.');
        } else if (unit === '\n') {
          await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
          await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        } else {
          await send('Input.insertText', { text: unit });
        }
      }
      const count = [...unit].length;
      current.sent += count;
      notify();
      // Pace on a schedule so the requested speed is the real speed, without
      // bursting to catch up after a slow page.
      due += count * perChar;
      const wait = due - Date.now();
      if (wait > 0) await pause(wait); else due = Date.now();
    }
  } catch (error) {
    current.error = error.message;
  } finally {
    current.finishing = true;
    if (engine) await engine.release();
    if (attached) {
      if (exactOn) {
        try { await page('Runtime.callFunctionOn', { objectId: current.focusId, functionDeclaration: EXACT_EDITOR, arguments: [{ value: false }], returnByValue: true }); } catch { /* page gone */ }
      }
      try { await chrome.debugger.detach(target); } catch { /* tab or debugger already closed */ }
    }
    last = {
      state: current.error ? 'error' : current.cancelled ? 'stopped' : 'done', sent: current.sent, total: current.total,
      message: current.error || (current.cancelled ? current.reason : 'Typing finished. Check the text in the page.')
    };
    if (last.state !== 'done') holdText(text);
    if (job === current) job = null;
    notify();
    try { await chrome.action.setBadgeText({ tabId: current.tabId, text: '' }); } catch { /* tab closed */ }
  }
}

async function startTyping(message) {
  if (job) throw Error('Typing is already running. Stop it before starting again.');
  if (typeof message.text !== 'string' || !message.text.length || message.text.length > MAX_CHARS) throw Error(`Enter between 1 and ${MAX_CHARS.toLocaleString('en-US')} characters.`);
  const settings = normalize(await chrome.storage.local.get(null));
  const tab = await chrome.tabs.get(message.tabId);
  if (job) throw Error('Typing is already running. Stop it before starting again.');
  if (!tab.active || !supportedUrl(tab.url)) throw Error('Open a regular website in the active tab first.');
  const text = message.text.replace(/\r\n?/g, '\n');
  const { cps, countdown, exact } = settings.typing;
  job = { tabId: tab.id, url: tab.url, state: 'countdown', startsAt: Date.now() + countdown * 1000, sent: 0, total: [...text].length, cps, exact, cancelled: false };
  const current = job;
  releaseHeld();
  void keepAlive(run(current, text));
  return { ok: true, ...status() };
}

async function toggleSite(tab) {
  const url = supportedUrl(tab?.url);
  if (!url) return;
  const settings = normalize(await chrome.storage.local.get(null));
  const enabled = CopycatSettings.effective(settings, url.hostname).enabled;
  await chrome.storage.local.set({ version: 2, sites: setRule(settings, url.hostname, 'enabled', !enabled) });
}

const ICONS = state => Object.fromEntries([16, 32, 48, 128].map(size => [size, `icons/icon${state ? '' : '-off'}-${size}.png`]));
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.type === 'typing-stop') { stop(); respond(status()); return; }
  if (message.type === 'site-state' && sender.tab?.id !== undefined && sender.frameId === 0) {
    chrome.action.setIcon({ tabId: sender.tab.id, path: ICONS(message.enabled) }).catch(() => {});
    siteState.set(sender.tab.id, message.enabled);
    if (sender.tab.active) menuTitle(sender.tab.id);
    return;
  }
  // Firefox content scripts fall back to the background page's clipboard
  // access when the page can't write (Chrome's service worker has none).
  if (message.type === 'clipboard-write' && sender.tab) {
    if (typeof message.text !== 'string') { respond({ ok: false }); return; }
    writeClipboard(message.text).then(ok => respond({ ok }), () => respond({ ok: false }));
    return true;
  }
  // The area the content script asked to read (it can't take screenshots).
  if (message.type === 'ocr-area' && sender.tab?.id !== undefined && sender.frameId === 0) {
    keepAlive(ocrRect(sender.tab, message)).then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  }
  // Only extension pages can start typing or inspect progress.
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  if (message.target === 'offscreen') return; // For the offscreen document, not us.
  if (message.type === 'typing-status') { respond(status()); return; }
  if (message.type === 'typing-text') { respond({ text: held }); return; }
  if (message.type === 'sync-status') { syncStatus().then(respond); return true; }
  if (message.type === 'sync-now') { syncNow().then(respond, error => respond({ error: error.message })); return true; }
  if (message.type === 'update-status') { updateStatus({ force: Boolean(message.force) }).then(respond, error => respond({ error: error.message })); return true; }
  if (message.type !== 'typing-start') return;
  startTyping(message).then(respond, error => respond({ ok: false, message: error.message }));
  return true;
});
chrome.runtime.onConnect?.addListener(port => {
  if (port.name !== 'typing' || port.sender?.id !== chrome.runtime.id || !port.sender?.url?.startsWith(chrome.runtime.getURL(''))) return;
  ports.add(port);
  port.onDisconnect.addListener(() => ports.delete(port));
  port.postMessage(status());
});
chrome.runtime.onInstalled?.addListener(async details => {
  // Persist the v2 shape (migrates v1's single copy switch).
  await chrome.storage.local.set(normalize(await chrome.storage.local.get(null)));
  createMenus();
  if (details?.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
  else if (details?.reason === 'update' && /^1\./.test(details.previousVersion || '')) chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html#whats-new') });
});

// ---- Right-click menu ------------------------------------------------------
const siteState = new Map(); // tabId -> enabled, reported by the top frame.
function createMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    const pages = ['page', 'frame', 'link', 'image', 'selection'];
    chrome.contextMenus.create({ id: 'copy-plain', title: 'Copy as plain text', contexts: ['selection'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'copy-markdown', title: 'Copy as Markdown', contexts: ['selection'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'copy-image-text', title: 'Copy text from image', contexts: ['image'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'copy-element', title: 'Copy text from here', contexts: ['page', 'frame', 'link', 'image'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'pick', title: 'Pick text to copy…', contexts: pages, documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'copy-area', title: 'Copy text from area…', contexts: pages, documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'sep', type: 'separator', contexts: pages, documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'toggle-site', title: 'Turn Copycat off on this site', contexts: pages, documentUrlPatterns: ['http://*/*', 'https://*/*'] });
  });
}
let titleRequest = 0;
async function menuTitle(tabId) {
  const request = ++titleRequest;
  // The background forgets what tabs reported when it's unloaded, so ask again.
  if (!siteState.has(tabId)) {
    const reply = await chrome.tabs.sendMessage(tabId, { type: 'site-state' }, { frameId: 0 }).catch(() => null);
    if (typeof reply?.enabled === 'boolean') siteState.set(tabId, reply.enabled);
    if (request !== titleRequest) return; // Another tab came to the front meanwhile.
  }
  const enabled = siteState.get(tabId) !== false;
  chrome.contextMenus?.update('toggle-site', { title: enabled ? 'Turn Copycat off on this site' : 'Turn Copycat on for this site' }, () => void chrome.runtime.lastError);
}
const toFrame = (tab, frameId, message) => chrome.tabs.sendMessage(tab.id, message, { frameId }).catch(() => {});
chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'copy-plain') toFrame(tab, info.frameId ?? 0, { type: 'copy-plain', fallback: info.selectionText });
  else if (info.menuItemId === 'copy-element') toFrame(tab, info.frameId ?? 0, { type: 'copy-element' });
  else if (info.menuItemId === 'pick') toFrame(tab, 0, { type: 'start-picker' });
  else if (info.menuItemId === 'copy-markdown') toFrame(tab, info.frameId ?? 0, { type: 'copy-markdown', fallback: info.selectionText });
  else if (info.menuItemId === 'copy-image-text') return keepAlive(ocrImage(tab, info.frameId ?? 0));
  else if (info.menuItemId === 'copy-area') toFrame(tab, 0, { type: 'start-area' });
  else if (info.menuItemId === 'toggle-site') toggleSite(tab);
});
chrome.tabs.onActivated.addListener(({ tabId }) => menuTitle(tabId));
// Each window has its own active tab, and the menu title is shared.
chrome.windows?.onFocusChanged.addListener(async windowId => {
  if (windowId < 0) return;
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (tab) menuTitle(tab.id);
});
chrome.tabs.onRemoved.addListener(tabId => siteState.delete(tabId));
chrome.tabs.onActivated.addListener(({ tabId }) => { if (job && job.tabId !== tabId) stop('Switched tabs. Typing stopped.'); });
chrome.tabs.onUpdated.addListener((tabId, change) => { if (job?.tabId === tabId && (change.status === 'loading' || change.url)) stop('Page changed. Typing stopped.'); });
chrome.tabs.onRemoved.addListener(tabId => { if (job?.tabId === tabId) stop('Tab closed. Typing stopped.'); });
chrome.debugger?.onDetach.addListener(source => { if (job?.tabId === source.tabId && !job.cancelled && !job.finishing) stop('Debugger disconnected. Typing stopped.'); });
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'stop-typing') stop();
  if (command === 'toggle-site' || command === 'pick-text' || command === 'copy-area') {
    tab ??= (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab?.id) return;
    if (command === 'toggle-site') toggleSite(tab);
    else toFrame(tab, 0, { type: command === 'pick-text' ? 'start-picker' : 'start-area' });
  }
});

// ---- Offscreen helper (Chrome) ---------------------------------------------
// Chrome's service worker has no DOM, clipboard or Web Workers, so OCR and
// clipboard writes run in an invisible extension page created on demand.
// Firefox's background page can do both itself.
let creatingOffscreen = null;
async function offscreen(message) {
  // A page that is still loading exists but can't answer yet.
  if (creatingOffscreen || !(await chrome.offscreen.hasDocument())) {
    creatingOffscreen ??= chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS', 'CLIPBOARD'],
      justification: 'Read text from images on this device and copy it to the clipboard.'
    }).catch(error => { if (!/single offscreen/i.test(error.message)) throw error; }).finally(() => { creatingOffscreen = null; });
    await creatingOffscreen;
  }
  return chrome.runtime.sendMessage({ target: 'offscreen', ...message });
}
async function writeClipboard(text) {
  if (globalThis.navigator?.clipboard?.writeText && typeof document !== 'undefined') {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  }
  if (!chrome.offscreen) return false;
  return Boolean((await offscreen({ type: 'clipboard', text }))?.ok);
}

// ---- Copy text from images (OCR) -------------------------------------------
async function recognize(image) {
  if (globalThis.CopycatOCR) return CopycatOCR.recognize(image); // Firefox background page.
  const result = await offscreen({ type: 'ocr', image });
  if (!result?.ok) throw Error(result?.message || 'The text reader failed to start.');
  return result;
}
const tell = (tab, message, ms) => chrome.tabs.sendMessage(tab.id, { type: 'toast', message, ms }, { frameId: 0 }).catch(() => {});
async function readAndCopy(tab, image) {
  tell(tab, 'Reading text…', 60000);
  try {
    const { text } = await recognize(image);
    if (!text) { tell(tab, 'No text found there.'); return; }
    const count = `${[...text].length.toLocaleString('en-US')} characters`;
    if (await writeClipboard(text).catch(() => false)) tell(tab, `Copied ${count} from the image`);
    // Fall back to the page's own copy (needs the content script's clipboard access).
    else await chrome.tabs.sendMessage(tab.id, { type: 'copy-text', text, suffix: ' from the image' }, { frameId: 0 }).catch(() => tell(tab, "Read the text, but couldn't copy it. Try again.", 4000));
  } catch (error) {
    tell(tab, `Couldn't read the text: ${error.message}`, 4000);
  }
}
// Cut `rect` (CSS pixels of a viewport of `width` CSS pixels) out of a
// screenshot of the visible tab. Small crops are scaled up for accuracy.
async function crop(screenshot, rect, width) {
  const bitmap = await createImageBitmap(await (await fetch(screenshot)).blob());
  const ratio = bitmap.width / width;
  const sx = Math.round(rect.x * ratio), sy = Math.round(rect.y * ratio);
  const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round(rect.width * ratio)));
  const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round(rect.height * ratio)));
  const scale = ratio < 2 ? 2 / ratio : 1;
  const canvas = new OffscreenCanvas(Math.round(sw * scale), Math.round(sh * scale));
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(binary)}`;
}
async function ocrRect(tab, { rect, width, page }) {
  if (!rect) { tell(tab, 'Scroll the text or image into view, then try again.'); return; }
  let screenshot;
  // The screenshot shows whichever tab is in front, so it must still be this one.
  const inFront = async () => (await chrome.tabs.get(tab.id)).active;
  try {
    if (!(await inFront())) return;
    const capture = () => chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    // Chrome allows two screenshots a second; wait a moment past that.
    screenshot = await capture().catch(async error => {
      if (!/PER_SECOND/.test(error?.message)) throw error;
      await pause(1100);
      if (await inFront()) return capture();
    });
    if (!(await inFront())) return;
    // The tab may have moved on to another page while the screenshot was taken.
    if (page && (await chrome.tabs.sendMessage(tab.id, { type: 'site-state' }, { frameId: 0 }).catch(() => null))?.page !== page) return;
  } catch (error) {
    tell(tab, "Copycat couldn't see this page. Start again from the right-click menu or the popup.", 4000);
    return;
  }
  let image;
  try { image = await crop(screenshot, rect, width); }
  catch { tell(tab, "Copycat couldn't cut out that area. Try a smaller one.", 4000); return; }
  await readAndCopy(tab, image);
}
async function ocrImage(tab, frameId) {
  const found = await chrome.tabs.sendMessage(tab.id, { type: 'ocr-image' }, { frameId }).catch(() => null);
  if (found?.image) return readAndCopy(tab, found.image);
  if (found?.rect && frameId === 0) return ocrRect(tab, found);
  tell(tab, found?.message || "Copycat can't read this image. Try Copy text from area… instead.", 4000);
}

// ---- Update checks (opt-in) -------------------------------------------------
// Off by default. When on, at most once a day Copycat asks GitHub for the
// newest release's version number: a plain request with no cookies or
// settings in it. Nothing is downloaded or installed automatically.
const UPDATE_SOURCES = [
  // GitHub's public API; the repository is public.
  'https://api.github.com/repos/CoolColby23/Copycat/releases/latest'
];
const DAY = 24 * 60 * 60 * 1000;
const RETRY = 60 * 60 * 1000; // After a failed check, such as starting up offline.
// Startup, the popup and settings can ask at the same moment: they share a check.
let checking = null;
async function updateStatus(options = {}) {
  if (checking && options.force && !checking.force) await checking.work.catch(() => {});
  if (!checking) {
    const current = { force: Boolean(options.force), work: checkUpdates(options) };
    checking = current;
    current.work.catch(() => {}).then(() => { if (checking === current) checking = null; });
  }
  return checking.work;
}
async function checkUpdates({ force = false } = {}) {
  const current = chrome.runtime.getManifest().version;
  const stored = await chrome.storage.local.get(null);
  const settings = normalize(stored);
  let info = stored.updateInfo && typeof stored.updateInfo === 'object' ? stored.updateInfo : null;
  // checkedAt is the last answer; triedAt the last failure (3.0.0 used checkedAt for both).
  const due = info?.error
    ? Date.now() - (info.triedAt ?? info.checkedAt ?? 0) > RETRY
    : !info?.checkedAt || Date.now() - info.checkedAt > DAY;
  if (force || (settings.updates && due)) {
    let error = '';
    for (const source of UPDATE_SOURCES) {
      try {
        const response = await fetch(source, { headers: { Accept: 'application/json' }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
        if (!response.ok) { error = response.status === 404 ? 'No published release found.' : `The update server answered ${response.status}.`; continue; }
        const release = await response.json();
        const latest = String(release.tag_name || release.version || '').replace(/^v/i, '');
        if (!latest) { error = 'The update server sent no version.'; continue; }
        info = { checkedAt: Date.now(), latest, url: release.html_url || release.notes_url || release.url_page || null };
        error = '';
        break;
      } catch (failure) { error = "Couldn't reach the update server."; }
    }
    if (error) info = { ...(info || {}), triedAt: Date.now(), error };
    await chrome.storage.local.set({ updateInfo: info });
  }
  return {
    enabled: settings.updates,
    current,
    ...(info || {}),
    available: Boolean(info?.latest && compareVersions(info.latest, current) > 0)
  };
}
chrome.runtime.onStartup?.addListener(() => { updateStatus().catch(() => {}); });

// ---- Settings sync (opt-in) --------------------------------------------------
// Off by default and switched per device ("sync" in storage.local, never
// synced). When on, the switches, site rules, typing, theme and update
// preferences are mirrored through the browser's own sync storage (your
// Google or Firefox account); Copycat runs no server. storage.local stays the
// source of truth: local edits are pushed after a short pause, and remote
// edits are copied into storage.local. Comparing snapshots stops echoes.
const SYNC_KEYS = new Set(['sites', ...CopycatSettings.SYNCED]);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let pushTimer = null;
let pulled = null; // What the last pull wrote, to tell its echo from an edit.
const syncedPart = local => CopycatSettings.fromSync(CopycatSettings.toSync(local));
const ARRIVING = "Your account's settings are still arriving. They'll be used once they're complete.";
async function syncLog(info) { await chrome.storage.local.set({ syncInfo: { at: Date.now(), ...info } }); }
function syncError(error) {
  const text = String(error?.message || error);
  if (/QUOTA_BYTES|quota/i.test(text) && !/WRITE_OPERATIONS/i.test(text)) return 'Too many site rules to sync (the browser allows about 100 KB). Remove some rules.';
  if (/WRITE_OPERATIONS/i.test(text)) return 'Synced too often; trying again in a minute.';
  return `Sync failed: ${text}`;
}
// Pushes, pulls and joins take turns: one that overlapped another could write
// back settings it read before the other finished.
let syncTurn = Promise.resolve();
const inTurn = work => {
  const result = syncTurn.then(work);
  syncTurn = result.catch(() => {});
  return result;
};
const pushSync = () => inTurn(push);
const pullSync = () => inTurn(pull);
const startSync = () => inTurn(join);
// Whether the account's copy can't be used yet. Missing items always wait.
// Shards from different versions wait too, but only for a moment: two devices
// writing at once can leave the account that way for good.
const MIXED_WAIT = 20000;
let mixed = { items: '', settled: false, timer: null };
function arriving(items) {
  if (CopycatSettings.syncIncomplete(items)) return true;
  if (!CopycatSettings.syncMixed(items)) return false;
  const seen = JSON.stringify(items);
  if (mixed.items === seen) return !mixed.settled;
  clearTimeout(mixed.timer);
  const current = mixed = { items: seen, settled: false, timer: null };
  current.timer = setTimeout(() => { current.settled = true; resumeSync().catch(() => {}); }, MIXED_WAIT);
  return true;
}
async function resumeSync() {
  const { sync, syncJoining, syncPending } = await chrome.storage.local.get(['sync', 'syncJoining', 'syncPending']);
  if (sync !== true) return;
  return syncJoining ? startSync() : syncPending ? pushSync() : pullSync();
}
async function push() {
  cancelPush();
  const local = await chrome.storage.local.get(null);
  if (local.sync !== true || !chrome.storage.sync) return;
  const mine = syncedPart(local);
  try {
    const remote = await chrome.storage.sync.get(null);
    if (arriving(remote)) {
      // Writing now would replace rules this device hasn't seen. The edit stays
      // pending, and the next change to the account brings us back here.
      await chrome.storage.local.set({ syncPending: true });
      return await syncLog({ error: ARRIVING });
    }
    const theirs = CopycatSettings.fromSync(remote);
    // Another device may have changed the account since this one last matched
    // it: send only what was edited here, and keep the rest of the account.
    const result = theirs && local.syncBase ? CopycatSettings.mergeSync(syncedPart(local.syncBase), mine, theirs) : mine;
    // Reading the account took a moment: sync may be off now, or edited again.
    const now = await chrome.storage.local.get(null);
    if (now.sync !== true) return;
    if (!sameJson(syncedPart(now), mine)) { schedulePush(); return; }
    if (!sameJson(result, mine)) {
      pulled = result;
      // Only what the account changed is written, so an edit saved this very
      // moment is touched as little as possible. The account's copy becomes the
      // base right away: if the push below fails, its rules aren't mistaken for
      // edits made here when it is tried again.
      const changed = Object.fromEntries(Object.entries(result).filter(([key, value]) => !sameJson(value, mine[key])));
      await chrome.storage.local.set({ ...changed, syncBase: theirs, syncPending: true });
    }
    const items = CopycatSettings.toSync(result);
    if (!theirs || !sameJson(theirs, result)) await chrome.storage.sync.set(items);
    await chrome.storage.local.set({ syncBase: result });
    // Shards past the new count are ignored by readers, so removing them second
    // is safe. Checked every time, in case an earlier removal failed.
    const stale = Object.keys(remote).filter(key => /^sites\d+$/.test(key) && !(key in items));
    if (stale.length) await chrome.storage.sync.remove(stale);
    await syncLog({ bytes: CopycatSettings.syncBytes(items) });
    // Done, unless another edit was made meanwhile.
    if (sameJson(syncedPart(await chrome.storage.local.get(null)), result)) await chrome.storage.local.remove('syncPending');
  } catch (error) {
    await syncLog({ error: syncError(error) });
    if (/WRITE_OPERATIONS/i.test(String(error?.message))) schedulePush(60000);
  }
}
let pushAwake = () => {};
function cancelPush() {
  clearTimeout(pushTimer); pushTimer = null;
  pushAwake(); pushAwake = () => {};
}
function schedulePush(delay = 1500) {
  cancelPush();
  pushTimer = setTimeout(() => { pushSync().catch(() => {}); }, delay);
  // A longer wait would outlast an idle background.
  if (delay > 20000) void keepAlive(new Promise(resolve => { pushAwake = resolve; }));
}
async function pull() {
  const local = await chrome.storage.local.get(null);
  if (local.sync !== true || !chrome.storage.sync || pushTimer) return; // A local edit is about to win.
  if (local.syncPending && !local.syncJoining) { schedulePush(); return; } // It was waiting for the account.
  const before = syncedPart(local);
  const items = await chrome.storage.sync.get(null);
  if (arriving(items)) return 'arriving'; // The rest brings us back here.
  const remote = CopycatSettings.fromSync(items);
  if (!remote) return;
  if (local.syncInfo?.error === ARRIVING) await syncLog({});
  if (local.syncJoining) return joinSync(local, remote);
  if (sameJson(remote, before)) {
    if (!sameJson(local.syncBase, remote)) await chrome.storage.local.set({ syncBase: remote });
    return;
  }
  // The account read takes a moment. If the settings changed meanwhile, that
  // edit is newer than this snapshot: drop the pull and let its push win.
  const now = await chrome.storage.local.get(null);
  if (pushTimer || now.sync !== true || now.syncPending || !sameJson(syncedPart(now), before)) return;
  pulled = remote;
  await chrome.storage.local.set({ version: 2, ...remote, syncBase: remote });
}
// Turning sync on: adopt what's already in the account (from another device),
// keep this device's site rules alongside, then push the result.
async function join() {
  if (!chrome.storage.sync) return syncLog({ error: "This browser doesn't support sync." });
  try {
    // Until the account has been read, nothing here may be pushed over it.
    await chrome.storage.local.set({ syncJoining: true });
    const items = await chrome.storage.sync.get(null);
    if (arriving(items)) return await syncLog({ error: ARRIVING });
    await joinSync(await chrome.storage.local.get(null), CopycatSettings.fromSync(items));
  } catch (error) { await syncLog({ error: syncError(error) }); }
}
async function joinSync(local, remote) {
  if (local.sync !== true) return;
  // Still owed to the account until the push below succeeds, even if the browser
  // closes first; otherwise the next pull would drop this device's own rules.
  await chrome.storage.local.set({ syncPending: true, ...(remote ? { version: 2, ...remote, sites: { ...remote.sites, ...normalize(local).sites }, syncBase: remote } : {}) });
  await chrome.storage.local.remove('syncJoining');
  await push();
}
async function syncNow() {
  await inTurn(async () => {
    const local = await chrome.storage.local.get(['sync', 'syncPending', 'syncJoining']);
    if (local.sync !== true) return;
    if (local.syncJoining) return join();
    // An edit waiting to be pushed is newer than the account: push it now.
    // Otherwise fetch the account first, and stop if it can't be read, so a
    // stale copy here never overwrites a newer one from another device.
    const pending = pushTimer !== null || local.syncPending === true;
    cancelPush();
    if (!pending) {
      try { if (await pull() === 'arriving') return await syncLog({ error: ARRIVING }); }
      catch (error) { return syncLog({ error: syncError(error) }); }
    }
    await push();
  });
  return syncStatus();
}
async function syncStatus() {
  const { sync, syncInfo } = await chrome.storage.local.get(['sync', 'syncInfo']);
  return { enabled: sync === true, available: Boolean(chrome.storage.sync), ...(syncInfo || {}) };
}
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'sync') { pullSync().catch(() => {}); return; }
  if (area !== 'local') return;
  // Turned off here or on another device: don't keep the saved text around.
  if (changes.snippets?.newValue === false) chrome.storage.session?.remove('snippets')?.catch?.(() => {});
  if ('sync' in changes) {
    if (changes.sync.newValue === true) startSync();
    else cancelPush();
    return;
  }
  if (Object.keys(changes).some(key => SYNC_KEYS.has(key))) {
    chrome.storage.local.get(null).then(async local => {
      if (local.sync !== true || local.syncJoining) return;
      // What a pull just wrote is not an edit. Pushing it back could overwrite
      // a newer change that arrives in the meantime.
      if (pulled && sameJson(syncedPart(local), pulled)) return;
      pulled = null;
      schedulePush();
      // Remembered on disk, so an edit made just before the browser closes
      // still beats the account's older copy next time.
      if (!local.syncPending) await chrome.storage.local.set({ syncPending: true });
    }).catch(() => {});
  }
});
chrome.runtime.onStartup?.addListener(() => { pullSync().catch(() => {}); });
// The background was unloaded (or the browser closed) before a push finished.
chrome.storage.local.get(['sync', 'syncPending', 'syncJoining']).then(({ sync, syncPending, syncJoining }) => {
  if (sync !== true) return;
  if (syncJoining) startSync();
  else if (syncPending && !pushTimer) schedulePush();
}).catch(() => {});

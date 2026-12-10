'use strict';
importScripts('settings.js');
const { normalize, setRule, supportedUrl } = CopycatSettings;
const MAX_CHARS = 20000;
let job = null;
let last = { state: 'idle', sent: 0, total: 0, message: 'Ready to type.' };
const ports = new Set();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function status() {
  if (!job) return last;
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
    else if (saved) { ed.updateOptions(Object.fromEntries(keys.filter(k => saved[k] !== undefined).map(k => [k, saved[k]]))); delete root.__copycatSaved; }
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

async function run(current, text) {
  const target = { tabId: current.tabId };
  const sendTo = (to, method, params) => chrome.debugger.sendCommand(to, method, params);
  const send = (method, params) => sendTo(target, method, params);
  let focusTarget = target; // The frame session that owns the focused element.
  const page = (method, params) => sendTo(focusTarget, method, params);
  let attached = false;
  let exactOn = false;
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
    current.editor ||= '';
    notify();
    const perChar = current.cps ? 1000 / current.cps : 0;
    let due = Date.now();
    for (const unit of units(text, current.cps)) {
      if (current.cancelled) break;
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
  void run(current, text);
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
  // Only extension pages can start typing or inspect progress.
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  if (message.type === 'typing-status') { respond(status()); return; }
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
    chrome.contextMenus.create({ id: 'copy-element', title: 'Copy text from here', contexts: ['page', 'frame', 'link', 'image'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'pick', title: 'Pick text to copy…', contexts: pages, documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'sep', type: 'separator', contexts: pages, documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'toggle-site', title: 'Turn Copycat off on this site', contexts: pages, documentUrlPatterns: ['http://*/*', 'https://*/*'] });
  });
}
function menuTitle(tabId) {
  const enabled = siteState.get(tabId) !== false;
  chrome.contextMenus?.update('toggle-site', { title: enabled ? 'Turn Copycat off on this site' : 'Turn Copycat on for this site' }, () => void chrome.runtime.lastError);
}
const toFrame = (tab, frameId, message) => chrome.tabs.sendMessage(tab.id, message, { frameId }).catch(() => {});
chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'copy-plain') toFrame(tab, info.frameId ?? 0, { type: 'copy-plain', fallback: info.selectionText });
  else if (info.menuItemId === 'copy-element') toFrame(tab, info.frameId ?? 0, { type: 'copy-element' });
  else if (info.menuItemId === 'pick') toFrame(tab, 0, { type: 'start-picker' });
  else if (info.menuItemId === 'toggle-site') toggleSite(tab);
});
chrome.tabs.onActivated.addListener(({ tabId }) => menuTitle(tabId));
chrome.tabs.onRemoved.addListener(tabId => siteState.delete(tabId));
chrome.tabs.onActivated.addListener(({ tabId }) => { if (job && job.tabId !== tabId) stop('Switched tabs. Typing stopped.'); });
chrome.tabs.onUpdated.addListener((tabId, change) => { if (job?.tabId === tabId && (change.status === 'loading' || change.url)) stop('Page changed. Typing stopped.'); });
chrome.tabs.onRemoved.addListener(tabId => { if (job?.tabId === tabId) stop('Tab closed. Typing stopped.'); });
chrome.debugger.onDetach.addListener(source => { if (job?.tabId === source.tabId && !job.cancelled && !job.finishing) stop('Debugger disconnected. Typing stopped.'); });
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'stop-typing') stop();
  if (command === 'toggle-site' || command === 'pick-text') {
    tab ??= (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab?.id) return;
    if (command === 'toggle-site') toggleSite(tab); else toFrame(tab, 0, { type: 'start-picker' });
  }
});

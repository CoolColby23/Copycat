const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const event = () => ({listeners: [], addListener(fn) {this.listeners.push(fn);}, removeListener() {}, async fire(...a) {for (const fn of this.listeners) await fn(...a);}});
function load(stored = {}) {
  const calls = {menus: [], created: [], messages: [], icons: [], updates: []};
  const chrome = {
    runtime: {id: 'ext', getURL: p => `chrome-extension://ext/${p}`, onMessage: event(), onConnect: event(), onInstalled: event(), lastError: null},
    storage: {local: {get: async () => JSON.parse(JSON.stringify(stored)), set: async c => Object.assign(stored, c)}},
    tabs: {create: async t => calls.created.push(t.url), get: async () => ({}), query: async () => [], sendMessage: async (...a) => calls.messages.push(a),
      onActivated: event(), onUpdated: event(), onRemoved: event()},
    contextMenus: {removeAll: fn => fn(), create: item => calls.menus.push(item), update: (id, props, fn) => { calls.updates.push([id, props.title]); fn?.(); }, onClicked: event()},
    action: {setIcon: async a => calls.icons.push(a), setBadgeText: async () => {}},
    commands: {onCommand: event()},
    debugger: {onDetach: event(), onEvent: event()}
  };
  const context = vm.createContext({chrome, URL, setTimeout});
  context.importScripts = file => vm.runInContext(fs.readFileSync(`extension/${file}`, 'utf8'), context);
  vm.runInContext(fs.readFileSync('extension/background.js', 'utf8'), context);
  return {chrome, calls, stored};
}
test('install migrates settings, creates menus and opens the welcome page', async () => {
  const {chrome, calls, stored} = load({copy: false, sites: {'a.com': false}});
  await chrome.runtime.onInstalled.fire({reason: 'install'});
  assert.equal(stored.version, 2);
  assert.equal(stored.menu, false, 'v1 copy switch carried over');
  assert.deepEqual(calls.menus.map(m => m.id), ['copy-plain', 'copy-element', 'pick', 'sep', 'toggle-site']);
  assert.deepEqual(calls.created, ['chrome-extension://ext/welcome.html']);
});
test('updates from v1 show what is new; later updates stay quiet', async () => {
  let {chrome, calls} = load();
  await chrome.runtime.onInstalled.fire({reason: 'update', previousVersion: '1.1.0'});
  assert.deepEqual(calls.created, ['chrome-extension://ext/welcome.html#whats-new']);
  ({chrome, calls} = load());
  await chrome.runtime.onInstalled.fire({reason: 'update', previousVersion: '2.0.0'});
  assert.deepEqual(calls.created, []);
});
test('menu clicks reach the clicked frame; site toggle writes a rule', async () => {
  const {chrome, calls, stored} = load();
  const tab = {id: 7, url: 'https://docs.example.com/x'};
  await chrome.contextMenus.onClicked.fire({menuItemId: 'copy-plain', frameId: 3, selectionText: 'hi'}, tab);
  await chrome.contextMenus.onClicked.fire({menuItemId: 'copy-element', frameId: 0}, tab);
  await chrome.contextMenus.onClicked.fire({menuItemId: 'pick', frameId: 3}, tab);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.messages)), [
    [7, {type: 'copy-plain', fallback: 'hi'}, {frameId: 3}],
    [7, {type: 'copy-element'}, {frameId: 0}],
    [7, {type: 'start-picker'}, {frameId: 0}]
  ]);
  await chrome.contextMenus.onClicked.fire({menuItemId: 'toggle-site'}, tab);
  await new Promise(r => setImmediate(r));
  assert.equal(stored.sites['docs.example.com'], false);
});
test('top-frame site state sets the icon and menu title', async () => {
  const {chrome, calls} = load();
  await chrome.runtime.onMessage.fire({type: 'site-state', enabled: false}, {id: 'ext', frameId: 0, tab: {id: 4, active: true}}, () => {});
  assert.match(calls.icons[0].path[16], /icon-off-16/);
  assert.deepEqual(calls.updates.at(-1), ['toggle-site', 'Turn Copycat on for this site']);
  await chrome.runtime.onMessage.fire({type: 'site-state', enabled: true}, {id: 'ext', frameId: 2, tab: {id: 4, active: true}}, () => {});
  assert.equal(calls.icons.length, 1, 'subframes do not change the icon');
});
test('keyboard commands pick text and toggle the site', async () => {
  const {chrome, calls, stored} = load();
  const tab = {id: 9, url: 'https://news.example.org/a'};
  await chrome.commands.onCommand.fire('pick-text', tab);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.messages)), [[9, {type: 'start-picker'}, {frameId: 0}]]);
  await chrome.commands.onCommand.fire('toggle-site', tab);
  await new Promise(r => setImmediate(r));
  assert.equal(stored.sites['news.example.org'], false);
  await chrome.commands.onCommand.fire('pick-text', undefined); // no active tab: ignored
  assert.equal(calls.messages.length, 1);
});

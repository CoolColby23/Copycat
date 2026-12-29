const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const event = () => ({listeners: [], addListener(fn) {this.listeners.push(fn);}, removeListener() {}, async fire(...a) {for (const fn of this.listeners) await fn(...a);}});
// A browser sync account shared by every device that loads with it.
function account() {
  const data = {}, devices = [];
  const notify = changes => { for (const device of devices) device.storage.onChanged.fire(changes, 'sync'); };
  return {data, devices, writes: 0, area() {
    const self = this;
    return {
      get: async () => JSON.parse(JSON.stringify(data)),
      set: async items => {
        for (const [key, value] of Object.entries(items)) if (key.length + JSON.stringify(value).length > 8192) throw Error('QUOTA_BYTES_PER_ITEM quota exceeded');
        const changes = {};
        for (const [key, value] of Object.entries(items)) { changes[key] = {oldValue: data[key], newValue: value}; data[key] = JSON.parse(JSON.stringify(value)); }
        self.writes++;
        notify(changes);
      },
      remove: async keys => { const changes = {}; for (const key of [].concat(keys)) { changes[key] = {oldValue: data[key]}; delete data[key]; } notify(changes); }
    };
  }};
}
function load(stored = {}, {firefox = false, sync = null, holdPushes = false} = {}) {
  const calls = {menus: [], created: [], messages: [], icons: [], updates: [], awake: new Set()};
  const onChanged = event();
  const local = {
    get: async () => JSON.parse(JSON.stringify(stored)),
    set: async c => { const changes = {}; for (const [k, v] of Object.entries(c)) { changes[k] = {oldValue: stored[k], newValue: v}; stored[k] = JSON.parse(JSON.stringify(v)); } onChanged.fire(changes, 'local'); },
    remove: async keys => { const changes = {}; for (const k of [].concat(keys)) { changes[k] = {oldValue: stored[k]}; delete stored[k]; } onChanged.fire(changes, 'local'); }
  };
  const chrome = {
    runtime: {id: 'ext', getURL: p => `chrome-extension://ext/${p}`, getManifest: () => ({version: '2.1.0'}), onMessage: event(), onConnect: event(), onInstalled: event(), onStartup: event(), lastError: null},
    storage: {local, onChanged, ...(sync ? {sync: sync.area()} : {})},
    tabs: {create: async t => calls.created.push(t.url), get: async () => ({}), query: async () => [], sendMessage: async (...a) => calls.messages.push(a),
      onActivated: event(), onUpdated: event(), onRemoved: event()},
    contextMenus: {removeAll: fn => fn(), create: item => calls.menus.push(item), update: (id, props, fn) => { calls.updates.push([id, props.title]); fn?.(); }, onClicked: event()},
    action: {setIcon: async a => calls.icons.push(a), setBadgeText: async () => {}},
    commands: {onCommand: event()},
    debugger: {onDetach: event(), onEvent: event()}
  };
  if (firefox) delete chrome.debugger;
  if (sync) sync.devices.push(chrome);
  // Sync waits 1.5 s after an edit before pushing; tests shorten that.
  // holdPushes keeps a scheduled push waiting, as during the real pause.
  const timer = holdPushes ? () => 1 : sync ? (fn, ms) => setTimeout(fn, Math.min(ms, 20)) : (fn, ms) => ms > 60000 ? setTimeout(fn, ms).unref() : setTimeout(fn, ms);
  // Which keep-alive timers are running.
  const every = (...a) => { const timer = setInterval(...a).unref(); calls.awake.add(timer); return timer; };
  const stopEvery = timer => { calls.awake.delete(timer); clearInterval(timer); };
  const context = vm.createContext({chrome, URL, setTimeout: timer, clearTimeout, setInterval: every, clearInterval: stopEvery, fetch: (...a) => calls.fetch(...a)});
  calls.fetch = async () => { throw Error('offline'); };
  context.importScripts = file => vm.runInContext(fs.readFileSync(`extension/${file}`, 'utf8'), context);
  vm.runInContext(fs.readFileSync('extension/background.js', 'utf8'), context);
  return {chrome, calls, stored};
}
test('install migrates settings, creates menus and opens the welcome page', async () => {
  const {chrome, calls, stored} = load({copy: false, sites: {'a.com': false}});
  await chrome.runtime.onInstalled.fire({reason: 'install'});
  assert.equal(stored.version, 2);
  assert.equal(stored.menu, false, 'v1 copy switch carried over');
  assert.deepEqual(calls.menus.map(m => m.id), ['copy-plain', 'copy-markdown', 'copy-image-text', 'copy-element', 'pick', 'copy-area', 'sep', 'toggle-site']);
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
test('Firefox manifest: event page, no debugger, host access and an add-on ID', () => {
  const {firefoxManifest} = require('../scripts/firefox-manifest.cjs');
  const chromeManifest = JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8'));
  const ff = firefoxManifest(chromeManifest);
  assert.deepEqual(ff.background, {scripts: ['settings.js', 'vendor/tesseract/tesseract.min.js', 'ocr.js', 'background.js']});
  assert.equal(ff.permissions.includes('offscreen'), false);
  assert.equal(ff.permissions.includes('debugger'), false);
  assert.equal('minimum_chrome_version' in ff, false);
  assert.equal('key' in ff, false, 'the Chrome ID key is not shipped to Firefox');
  assert.ok(chromeManifest.key, 'the Chrome manifest pins its ID');
  assert.deepEqual(ff.host_permissions, ['http://*/*', 'https://*/*']);
  assert.match(ff.browser_specific_settings.gecko.id, /^[\w.-]+@[\w.-]+$/);
  assert.deepEqual(ff.browser_specific_settings.gecko.data_collection_permissions, {required: ['none']});
  assert.equal(ff.version, chromeManifest.version);
  assert.ok(chromeManifest.permissions.includes('debugger'), 'the Chrome manifest is left untouched');
});
test('without chrome.debugger (Firefox) typing claims the focused field through the content script', async () => {
  const {chrome, calls} = load({typing: {cps: 0, countdown: 0, exact: true}}, {firefox: true});
  chrome.tabs.get = async () => ({id: 5, active: true, url: 'https://example.com/'});
  chrome.tabs.sendMessage = async (...a) => { calls.messages.push(a); return a[1].type === 'typing-claim' ? {ok: true, frameId: 2, editor: ''} : {ok: true}; };
  const respond = await new Promise(r => chrome.runtime.onMessage.listeners[0]({type: 'typing-start', tabId: 5, text: 'hi'}, {id: 'ext', url: 'chrome-extension://ext/popup.html'}, r));
  assert.equal(respond.ok, true);
  for (let i = 0; i < 50 && !calls.messages.some(m => m[1].type === 'typing-release'); i++) await new Promise(r => setTimeout(r, 5));
  const sent = JSON.parse(JSON.stringify(calls.messages.map(([, message, options]) => [message.type, options?.frameId])));
  assert.deepEqual(sent, [['typing-claim', null], ['typing-insert', 2], ['typing-release', 2]]);
});
test('update checks: off by default, daily when on, manual on request, no cookies', async () => {
  const {chrome, calls, stored} = load();
  const ask = force => new Promise(r => chrome.runtime.onMessage.listeners[0]({type: 'update-status', force}, {id: 'ext', url: 'chrome-extension://ext/popup.html'}, r));
  const requests = [];
  calls.fetch = async (url, options) => { requests.push([url, options.credentials]); return {ok: true, status: 200, json: async () => ({tag_name: 'v2.3.0', html_url: 'https://github.com/x/releases/v2.3.0'})}; };
  let info = await ask(false);
  assert.equal(info.enabled, false);
  assert.equal(requests.length, 0, 'off by default: no request');
  stored.updates = true;
  info = await ask(false);
  assert.equal(info.available, true);
  assert.equal(info.latest, '2.3.0');
  assert.deepEqual(requests, [['https://api.github.com/repos/CoolColby23/Copycat/releases/latest', 'omit']]);
  await ask(false);
  assert.equal(requests.length, 1, 'at most once a day');
  stored.updates = false;
  info = await ask(true);
  assert.equal(requests.length, 2, 'Check now works even when automatic checks are off');
  calls.fetch = async () => ({ok: true, status: 200, json: async () => ({tag_name: 'v2.1.0'})});
  info = await ask(true);
  assert.equal(info.available, false, 'same version: nothing to update');
  calls.fetch = async () => { throw Error('offline'); };
  info = await ask(true);
  assert.match(info.error, /reach/);
  assert.equal(info.latest, '2.1.0', 'keeps the last known version');
  // A failure, such as starting up offline, is retried within the hour, not the day.
  stored.updates = true;
  const offline = stored.updateInfo;
  assert.ok(offline.checkedAt <= offline.triedAt, 'the last answer keeps its own time');
  calls.fetch = async () => ({ok: true, status: 200, json: async () => ({tag_name: 'v2.4.0'})});
  assert.equal((await ask(false)).latest, '2.1.0', 'not again right away');
  offline.triedAt -= 61 * 60 * 1000;
  info = await ask(false);
  assert.equal(info.latest, '2.4.0');
  assert.equal(info.error, undefined);
  // Failures saved by 3.0.0 have no time of their own.
  stored.updateInfo = {checkedAt: Date.now() - 2 * 60 * 60 * 1000, error: 'offline', latest: '2.1.0'};
  assert.equal((await ask(false)).latest, '2.4.0');
});
test('version comparison is numeric', () => {
  const {compareVersions} = (() => { const c = vm.createContext({}); vm.runInContext(fs.readFileSync('extension/settings.js', 'utf8'), c); return c.CopycatSettings; })();
  assert.ok(compareVersions('2.10.0', '2.9.9') > 0);
  assert.ok(compareVersions('v2.1', '2.1.0') === 0);
  assert.ok(compareVersions('2.0.0', '2.0.1') < 0);
});

const settle = (ms = 80) => new Promise(r => setTimeout(r, ms));
test('sync is off by default: nothing reaches the account', async () => {
  const cloud = account();
  const {chrome} = load({version: 2, sites: {}}, {sync: cloud});
  await chrome.storage.local.set({copy: false, sites: {'a.com': false}});
  await settle();
  assert.deepEqual(cloud.data, {});
  assert.equal(cloud.writes, 0);
});
test('sync mirrors settings and site rules between two devices, without echo writes', async () => {
  const cloud = account();
  const laptop = load({version: 2, theme: 'dark', sites: {'school.edu': false}}, {sync: cloud});
  const desktop = load({version: 2, sites: {'work.com': true}}, {sync: cloud});
  await laptop.chrome.storage.local.set({sync: true});
  await settle();
  assert.equal(cloud.data.prefs.theme, 'dark');
  assert.deepEqual(cloud.data.sites0, {'school.edu': false});
  assert.equal(laptop.stored.syncInfo.error, undefined);
  // The second device adopts the account's settings and adds its own rules.
  await desktop.chrome.storage.local.set({sync: true});
  await settle(150);
  assert.equal(desktop.stored.theme, 'dark');
  assert.deepEqual(desktop.stored.sites, {'school.edu': false, 'work.com': true});
  assert.deepEqual(laptop.stored.sites, {'school.edu': false, 'work.com': true}, 'the first device receives the merged rules');
  // An edit on one device arrives on the other; removing a rule removes it everywhere.
  await desktop.chrome.storage.local.set({paste: false, sites: {'work.com': true}});
  await settle(150);
  assert.equal(laptop.stored.paste, false);
  assert.deepEqual(laptop.stored.sites, {'work.com': true});
  const writes = cloud.writes;
  await settle(150);
  assert.equal(cloud.writes, writes, 'applying a remote change does not write it back');
  // Device-only state stays local.
  assert.equal('sync' in cloud.data.prefs || 'updateInfo' in cloud.data || 'syncInfo' in cloud.data, false);
  // Turning sync off on one device stops it there only.
  await laptop.chrome.storage.local.remove(['sync', 'syncInfo']);
  await desktop.chrome.storage.local.set({theme: 'light'});
  await settle(150);
  assert.equal(laptop.stored.theme, 'dark');
  assert.equal(cloud.data.prefs.theme, 'light');
});
test('many site rules are split across items under the 8 KB limit and read back whole', async () => {
  const S = (() => { const c = vm.createContext({}); vm.runInContext(fs.readFileSync('extension/settings.js', 'utf8'), c); return c.CopycatSettings; })();
  const sites = {};
  for (let i = 0; i < 1500; i++) sites[`site-number-${i}.example.com`] = i % 3 ? {copy: true, paste: false} : false;
  const items = S.toSync({version: 2, sites});
  assert.ok(items.shards > 5);
  for (const [key, value] of Object.entries(items)) assert.ok(key.length + JSON.stringify(value).length <= 8192, `${key} fits`);
  assert.deepEqual(S.fromSync(JSON.parse(JSON.stringify(items))).sites, S.normalize({sites}).sites);
  assert.ok(S.syncBytes(items) < 102400, 'fits the 100 KB total');
  assert.equal(S.fromSync({}), null, 'an empty account has nothing to adopt');
  // Shards past the count (left over from a bigger list) are ignored.
  assert.deepEqual(Object.keys(S.fromSync({prefs: {}, shards: 1, sites0: {'a.com': true}, sites1: {'b.com': true}}).sites), ['a.com']);
});
test('shrinking the rule list removes leftover shards; quota errors are reported', async () => {
  const cloud = account();
  const many = {};
  for (let i = 0; i < 600; i++) many[`host-${i}.example.org`] = false;
  const {chrome, stored} = load({version: 2, sites: many, sync: true}, {sync: cloud});
  await chrome.runtime.onMessage.listeners[0]({type: 'sync-now'}, {id: 'ext', url: 'chrome-extension://ext/options.html'}, () => {});
  await settle();
  assert.ok(cloud.data.shards > 1);
  await chrome.storage.local.set({sites: {'one.com': true}});
  await settle();
  assert.deepEqual(Object.keys(cloud.data).filter(k => k.startsWith('sites')), ['sites0']);
  // Over the account limit: the error is shown, local settings stay.
  cloud.area = () => ({get: async () => ({}), set: async () => { throw Error('QUOTA_BYTES quota exceeded'); }, remove: async () => {}});
  const second = load({version: 2, sites: {'x.com': true}}, {sync: cloud});
  await second.chrome.storage.local.set({sync: true});
  await settle();
  assert.match(second.stored.syncInfo.error, /Too many site rules/);
  assert.deepEqual(second.stored.sites, {'x.com': true});
  const status = await new Promise(r => second.chrome.runtime.onMessage.listeners[0]({type: 'sync-status'}, {id: 'ext', url: 'chrome-extension://ext/options.html'}, r));
  assert.equal(status.enabled, true);
  assert.match(status.error, /Too many/);
  assert.ok(stored.syncInfo.bytes > 0);
});
const syncNow = chrome => new Promise(r => chrome.runtime.onMessage.listeners[0]({type: 'sync-now'}, {id: 'ext', url: 'chrome-extension://ext/options.html'}, r));
test('Sync now right after an edit pushes the edit instead of pulling the older account copy', async () => {
  const cloud = account();
  const S = (() => { const c = vm.createContext({}); vm.runInContext(fs.readFileSync('extension/settings.js', 'utf8'), c); return c.CopycatSettings; })();
  Object.assign(cloud.data, JSON.parse(JSON.stringify(S.toSync({version: 2, sites: {'a.com': false}}))));
  const {chrome, stored} = load({version: 2, sync: true, sites: {'a.com': false}}, {sync: cloud, holdPushes: true});
  await chrome.storage.local.set({sites: {'a.com': false, 'new.com': false}});
  await settle();
  await syncNow(chrome);
  assert.deepEqual(stored.sites, {'a.com': false, 'new.com': false}, 'the new rule is kept');
  assert.deepEqual(cloud.data.sites0, {'a.com': false, 'new.com': false}, 'and reaches the account');
});
test('Sync now stops when the account cannot be read, so nothing stale is pushed', async () => {
  const cloud = account();
  let writes = 0, reads = 0;
  // Only the first read fails; a push that read again would then overwrite the account.
  cloud.area = () => ({get: async () => { if (!reads++) throw Error('Sync is unavailable'); return {}; }, set: async () => { writes++; }, remove: async () => {}});
  const {chrome, stored} = load({version: 2, sync: true, sites: {'old.com': true}}, {sync: cloud});
  const status = await syncNow(chrome);
  assert.equal(writes, 0);
  assert.match(stored.syncInfo.error, /Sync is unavailable/);
  assert.match(status.error, /Sync is unavailable/);
});
test('a pull is dropped when the settings change while the account is being read', async () => {
  const cloud = account();
  const remote = {prefs: {theme: 'light'}, shards: 1, sites0: {'remote.com': true}};
  let stored;
  // The user saves a rule while the account read is in flight.
  cloud.area = () => ({get: async () => { stored.sites = {'mine.com': false}; return JSON.parse(JSON.stringify(remote)); }, set: async () => {}, remove: async () => {}});
  let chrome;
  ({chrome, stored} = load({version: 2, sync: true, sites: {}}, {sync: cloud, holdPushes: true}));
  await chrome.storage.onChanged.fire({prefs: {newValue: remote.prefs}}, 'sync');
  await settle();
  assert.deepEqual(stored.sites, {'mine.com': false}, 'the newer local edit survives');
  assert.notEqual(stored.theme, 'light');
});
const model = () => { const c = vm.createContext({}); vm.runInContext(fs.readFileSync('extension/settings.js', 'utf8'), c); return c.CopycatSettings; };
const copy = value => JSON.parse(JSON.stringify(value));
test('two account changes in a row: the first one\'s echo does not overwrite the second', async () => {
  const cloud = account();
  const S = model();
  Object.assign(cloud.data, copy(S.toSync({version: 2, sites: {'a.com': false}})));
  const {chrome, stored} = load({version: 2, sync: true, sites: {'a.com': false}}, {sync: cloud});
  const area = cloud.area();
  await area.set(copy(S.toSync({version: 2, sites: {'a.com': false, 'b.com': false}})));
  await settle(5);
  await area.set(copy(S.toSync({version: 2, sites: {'a.com': false, 'b.com': false, 'c.com': false}})));
  await settle(150);
  assert.deepEqual(Object.keys(cloud.data.sites0), ['a.com', 'b.com', 'c.com'], 'the account keeps the newest rules');
  assert.deepEqual(Object.keys(stored.sites), ['a.com', 'b.com', 'c.com'], 'and this device gets them');
  assert.equal(cloud.writes, 2, 'nothing was written back');
});
test('a rule list that has only partly arrived is not taken for a shorter list', async () => {
  const cloud = account();
  const S = model();
  const sites = {};
  for (let i = 0; i < 600; i++) sites[`host-${String(i).padStart(3, '0')}.example.org`] = false;
  const {chrome, stored} = load({version: 2, sync: true, sites}, {sync: cloud});
  const items = copy(S.toSync({version: 2, sites: {...sites, 'new.com': true}}));
  assert.ok(items.shards > 1);
  const {sites1, ...first} = items;
  await cloud.area().set(first);
  await settle(150);
  assert.equal(Object.keys(stored.sites).length, 600, 'waits for the rest');
  await cloud.area().set({sites1});
  await settle(150);
  assert.equal(Object.keys(stored.sites).length, 601);
  // A device that turns sync on mid-arrival waits too, and pushes nothing.
  const late = account();
  Object.assign(late.data, copy(first));
  const second = load({version: 2, sites: {'mine.com': true}}, {sync: late});
  await second.chrome.storage.local.set({sync: true});
  await settle(150);
  assert.equal(late.writes, 0);
  assert.match(second.stored.syncInfo.error, /still arriving/);
  await late.area().set({sites1});
  await settle(150);
  assert.equal(Object.keys(second.stored.sites).length, 602, 'then adopts the account and keeps its own rule');
  assert.equal(second.stored.syncJoining, undefined);
  assert.equal(second.stored.syncInfo.error, undefined);
});
test('an edit made just before the browser closed is pushed on the next start, not reverted', async () => {
  const cloud = account();
  const S = model();
  Object.assign(cloud.data, copy(S.toSync({version: 2, sites: {}})));
  const before = load({version: 2, sync: true, sites: {}}, {sync: cloud, holdPushes: true});
  await before.chrome.storage.local.set({sites: {'late.com': false}});
  await settle();
  assert.deepEqual(cloud.data.sites0, undefined, 'closed before the push');
  cloud.devices.length = 0;
  const after = load(copy(before.stored), {sync: cloud});
  await after.chrome.runtime.onStartup.fire();
  await settle(150);
  assert.deepEqual(after.stored.sites, {'late.com': false});
  assert.deepEqual(cloud.data.sites0, {'late.com': false});
  assert.equal(after.stored.syncPending, undefined);
});
test('menu title asks the page when the background has forgotten the tab', async () => {
  const {chrome, calls} = load();
  chrome.tabs.sendMessage = async (id, message) => message.type === 'site-state' ? {enabled: false} : undefined;
  await chrome.tabs.onActivated.fire({tabId: 12});
  await settle(5);
  assert.deepEqual(calls.updates.at(-1), ['toggle-site', 'Turn Copycat on for this site']);
});
test('settings exported by v2 import unchanged; a parent rule is respected', () => {
  const S = model();
  // Written by v2.0.0's own Export.
  const exported = {version: 2, copy: true, select: false, menu: true, paste: true, autofill: true, sites: {'a.com': false, 'b.com': {menu: false, enabled: true}}, typing: {cps: 45, countdown: 3, exact: false}, theme: 'dark', snippets: false};
  const now = copy(S.normalize(exported));
  for (const key of Object.keys(exported)) assert.deepEqual(now[key], exported[key], key);
  assert.equal(now.plain, false);
  assert.equal(now.updates, false);
  const settings = S.normalize({version: 2, sites: {'example.com': {copy: false}}});
  assert.equal(S.inherited(settings, 'www.example.com', 'copy'), false);
  assert.equal(S.inherited(settings, 'example.com', 'copy'), true);
});
test('when the shortcut editor cannot open, the directions match the browser', async () => {
  for (const [userAgent, expected] of [['Chrome/140.0', /chrome:\/\/extensions\/shortcuts/], ['Firefox/130.0', /about:addons/]]) {
    const context = vm.createContext({navigator: {userAgent}, chrome: {tabs: {create: async () => { throw Error('blocked'); }}}});
    vm.runInContext(fs.readFileSync('extension/settings.js', 'utf8'), context);
    assert.match(await context.CopycatSettings.openShortcuts(), expected);
  }
});
test('an account change during a push does not replace the edit being pushed', async () => {
  const cloud = account();
  const S = model();
  Object.assign(cloud.data, copy(S.toSync({version: 2, sites: {}})));
  const {chrome, stored} = load({version: 2, sync: true, sites: {}}, {sync: cloud});
  const read = chrome.storage.sync.get;
  chrome.storage.sync.get = async key => { await settle(60); return read(key); };
  await chrome.storage.local.set({sites: {'mine.com': false}});
  await settle(40); // The push has started and is waiting for the account.
  await chrome.storage.onChanged.fire({prefs: {}}, 'sync');
  await settle(300);
  assert.deepEqual(stored.sites, {'mine.com': false});
  assert.deepEqual(cloud.data.sites0, {'mine.com': false});
});
test('update checks asked for at the same moment share one request', async () => {
  const {chrome, calls, stored} = load({version: 2, updates: true});
  let requests = 0;
  calls.fetch = async () => { requests++; await settle(20); return {ok: true, status: 200, json: async () => ({tag_name: 'v9.0.0'})}; };
  const ask = () => new Promise(r => chrome.runtime.onMessage.listeners[0]({type: 'update-status'}, {id: 'ext', url: 'chrome-extension://ext/popup.html'}, r));
  const [a, b] = await Promise.all([ask(), ask(), chrome.runtime.onStartup.fire()]);
  assert.equal(requests, 1);
  assert.equal(a.latest, '9.0.0');
  assert.equal(b.available, true);
  assert.equal(stored.updateInfo.latest, '9.0.0');
});
test('leftover rule shards are removed even when the settings already match', async () => {
  const cloud = account();
  Object.assign(cloud.data, copy(model().toSync({version: 2, sites: {'a.com': false}})), {sites1: {'old.com': true}});
  const {chrome} = load({version: 2, sync: true, sites: {'a.com': false}}, {sync: cloud});
  await syncNow(chrome);
  assert.equal('sites1' in cloud.data, false);
});
test('an edit on a device that is behind does not bring back a rule removed elsewhere', async () => {
  const cloud = account();
  const S = model();
  const start = {version: 2, sync: true, sites: {'gone.com': false, 'both.com': false}};
  Object.assign(cloud.data, copy(S.toSync(start)));
  const {chrome, stored} = load({...start}, {sync: cloud});
  await syncNow(chrome); // Both sides now agree.
  await settle();
  // Another device removes a rule and adds one; this one hasn't heard yet.
  const changed = copy(S.toSync({version: 2, sites: {'both.com': false, 'theirs.com': true}}));
  for (const key of Object.keys(cloud.data)) delete cloud.data[key];
  Object.assign(cloud.data, changed);
  await chrome.storage.local.set({theme: 'dark', sites: {'gone.com': false, 'both.com': true}});
  await settle(200);
  assert.deepEqual(cloud.data.sites0, {'both.com': true, 'theirs.com': true});
  assert.equal(cloud.data.prefs.theme, 'dark');
  assert.deepEqual(stored.sites, {'both.com': true, 'theirs.com': true});
  assert.equal(stored.syncPending, undefined);
});
test('a failed push does not turn rules taken from the account into edits made here', async () => {
  const cloud = account();
  const S = model();
  const start = {version: 2, sync: true, sites: {}};
  Object.assign(cloud.data, copy(S.toSync(start)));
  const {chrome, stored} = load({...start}, {sync: cloud});
  await syncNow(chrome);
  await settle();
  Object.assign(cloud.data, copy(S.toSync({version: 2, sites: {'theirs.com': true}})));
  const write = chrome.storage.sync.set;
  chrome.storage.sync.set = async () => { throw Error('Sync is unavailable'); };
  await chrome.storage.local.set({sites: {'mine.com': false}});
  await settle(150);
  assert.deepEqual(stored.sites, {'mine.com': false, 'theirs.com': true});
  assert.equal(stored.syncPending, true);
  // The other device removes its rule before this one tries again.
  chrome.storage.sync.set = write;
  delete cloud.data.sites0;
  Object.assign(cloud.data, copy(S.toSync({version: 2, sites: {}})));
  await syncNow(chrome);
  await settle();
  assert.deepEqual(cloud.data.sites0, {'mine.com': false});
  assert.deepEqual(stored.sites, {'mine.com': false});
  assert.equal(stored.syncPending, undefined);
});
test('a device that joins but closes before its first push still adds its rules', async () => {
  const cloud = account();
  Object.assign(cloud.data, copy(model().toSync({version: 2, sites: {'account.com': true}})));
  const before = load({version: 2, sites: {'mine.com': false}}, {sync: cloud, holdPushes: true});
  before.chrome.storage.sync.set = () => new Promise(() => {}); // Closed mid-push.
  await before.chrome.storage.local.set({sync: true});
  await settle();
  assert.equal(before.stored.syncJoining, undefined);
  cloud.devices.length = 0;
  const after = load(copy(before.stored), {sync: cloud});
  await after.chrome.runtime.onStartup.fire();
  await settle(150);
  assert.deepEqual(cloud.data.sites0, {'account.com': true, 'mine.com': false});
  assert.deepEqual(after.stored.sites, {'account.com': true, 'mine.com': false});
});
test('Sync now writes nothing while the account is still arriving', async () => {
  const S = model();
  for (const drop of ['sites0', 'shards']) {
    const cloud = account();
    Object.assign(cloud.data, copy(S.toSync({version: 2, sites: {'new.com': true}})));
    delete cloud.data[drop];
    const {chrome, stored} = load({version: 2, sync: true, sites: {'old.com': true}}, {sync: cloud});
    const status = await syncNow(chrome);
    assert.equal(cloud.writes, 0, drop);
    assert.match(status.error, /still arriving/);
    assert.deepEqual(stored.sites, {'old.com': true});
  }
});
test('turning sync off while a push waits for the account stops the push', async () => {
  const cloud = account();
  const {chrome} = load({version: 2, sync: true, sites: {}}, {sync: cloud});
  const read = chrome.storage.sync.get;
  chrome.storage.sync.get = async key => { await settle(60); return read(key); };
  await chrome.storage.local.set({sites: {'private.com': false}});
  await settle(40);
  await chrome.storage.local.remove(['sync', 'syncPending']);
  await settle(150);
  assert.equal(cloud.writes, 0);
});
test('a slow reply from a tab you left does not change the menu title', async () => {
  const {chrome, calls} = load();
  chrome.tabs.sendMessage = async id => { await settle(id === 1 ? 40 : 1); return {enabled: id !== 1}; };
  chrome.tabs.onActivated.fire({tabId: 1});
  chrome.tabs.onActivated.fire({tabId: 2});
  await settle(80);
  assert.deepEqual(calls.updates.at(-1), ['toggle-site', 'Turn Copycat off on this site']);
});
test('the notes for Mozilla reviewers name the bundled library versions', () => {
  const notes = JSON.parse(fs.readFileSync('scripts/amo-metadata.json', 'utf8')).version.approval_notes;
  for (const line of fs.readFileSync('extension/vendor/tesseract/VERSIONS.txt', 'utf8').trim().split('\n')) {
    const at = line.lastIndexOf('@');
    assert.ok(notes.includes(`${line.slice(0, at)} ${line.slice(at + 1)}`), line);
  }
});

test('a pending edit waits for an account that is still arriving, then joins it', async () => {
  const S = model();
  for (const drop of ['sites0', 'shards', 'prefs']) {
    const cloud = account();
    const start = {version: 2, sync: true, sites: {'old.com': true}};
    Object.assign(cloud.data, copy(S.toSync({version: 2, theme: 'dark', sites: {'old.com': true, 'theirs.com': true}})));
    const late = {[drop]: cloud.data[drop]};
    delete cloud.data[drop];
    const {chrome, stored} = load({...start, syncBase: copy(S.fromSync(S.toSync(start)))}, {sync: cloud});
    await chrome.storage.local.set({sites: {'old.com': true, 'mine.com': false}});
    await settle(150);
    assert.equal(cloud.writes, 0, drop);
    assert.equal(stored.syncPending, true);
    assert.match(stored.syncInfo.error, /still arriving/);
    assert.match((await syncNow(chrome)).error, /still arriving/);
    assert.equal(cloud.writes, 0, `${drop}: Sync now waits too`);
    await cloud.area().set(late);
    await settle(150);
    assert.deepEqual(copy(S.fromSync(cloud.data)).sites, {'mine.com': false, 'old.com': true, 'theirs.com': true});
    assert.deepEqual(stored.sites, {'mine.com': false, 'old.com': true, 'theirs.com': true});
    assert.equal(stored.theme, 'dark');
    assert.equal(stored.syncPending, undefined);
    assert.equal(stored.syncInfo.error, undefined);
  }
});
test('a slow push that finishes late does not undo a newer edit', async () => {
  const cloud = account();
  const start = {version: 2, sync: true, theme: 'system', sites: {}};
  Object.assign(cloud.data, copy(model().toSync(start)));
  const {chrome, stored} = load({...start}, {sync: cloud});
  await syncNow(chrome);
  const write = chrome.storage.sync.set;
  let first = true;
  chrome.storage.sync.set = async items => { if (first) { first = false; await settle(120); } return write(items); };
  await chrome.storage.local.set({theme: 'dark'});
  await settle(50); // The first push is now stuck writing.
  await chrome.storage.local.set({theme: 'light'});
  await settle(400);
  assert.equal(cloud.data.prefs.theme, 'light');
  assert.equal(stored.theme, 'light');
  assert.equal(stored.syncPending, undefined);
});
test('edits to different switches of one site, or different typing settings, both survive a merge', () => {
  const S = model();
  const part = raw => S.fromSync(S.toSync({version: 2, ...raw}));
  const merge = (base, local, remote) => copy(S.mergeSync(part(base), part(local), part(remote)));
  assert.deepEqual(merge({}, {sites: {'a.com': {paste: false}}}, {sites: {'a.com': {menu: true}}}).sites, {'a.com': {menu: true, paste: false}});
  assert.deepEqual(merge({}, {typing: {cps: 45}}, {typing: {countdown: 0}}).typing, {cps: 45, countdown: 0, exact: true});
  const both = {sites: {'a.com': {menu: true, paste: false}}};
  assert.deepEqual(merge(both, {sites: {'a.com': {menu: true}}}, {sites: {'a.com': {menu: true, paste: false, copy: false}}}).sites, {'a.com': {copy: false, menu: true}}, 'a switch reset here stays reset');
  assert.deepEqual(merge(both, both, {sites: {}}).sites, {}, 'a rule removed elsewhere stays removed');
  assert.deepEqual(merge(both, {sites: {}}, both).sites, {}, 'and so does one removed here');
  assert.deepEqual(merge({sites: {'a.com': false}}, {sites: {'a.com': true}}, {sites: {'a.com': false}}).sites, {'a.com': true}, 'plain on/off rules keep their short form');
  assert.deepEqual(merge({sites: {'a.com': false}}, {sites: {'a.com': false}}, {sites: {'a.com': {enabled: false, copy: false}}}).sites, {'a.com': {enabled: false, copy: false}});
});
test('rule shards from different versions wait a moment, but never forever', async () => {
  const S = model();
  const list = extra => { const sites = {...extra}; for (let i = 0; i < 600; i++) sites[`host-${String(i).padStart(3, '0')}.example.org`] = false; return {version: 2, sites}; };
  const older = copy(S.toSync(list())), newer = copy(S.toSync(list({'aaa.com': true})));
  assert.ok(newer.shards > 1);
  const mixed = {...newer, sites1: older.sites1};
  assert.equal(S.syncMixed(newer), false);
  assert.equal(S.syncMixed(mixed), true);
  // 3.0.0 writes no sums, and browsers may return keys in another order.
  const {sums, ...legacy} = newer.prefs;
  assert.equal(S.syncMixed({...mixed, prefs: legacy}), false);
  const rule = copy(S.toSync({version: 2, sites: {'a.com': {copy: false, menu: true}, 'b.com': true}}));
  assert.equal(S.syncMixed({...rule, sites0: {'b.com': true, 'a.com': {menu: true, copy: false}}}), false);
  assert.deepEqual(Object.keys(S.fromSync(newer)), Object.keys(S.fromSync({...newer, prefs: legacy})), 'the sums are not a setting');

  const waiting = account();
  Object.assign(waiting.data, copy(mixed));
  const held = load({...copy(list()), sync: true}, {sync: waiting, holdPushes: true});
  await waiting.area().set({});
  await settle();
  assert.equal('aaa.com' in held.stored.sites, false, 'not used yet');
  await waiting.area().set({sites1: newer.sites1});
  await settle();
  assert.equal(held.stored.sites['aaa.com'], true, 'used once it is whole');
  // Two devices that wrote at once can leave it mixed for good.
  const stuck = account();
  Object.assign(stuck.data, copy(mixed));
  const {stored} = load({...copy(list()), sync: true}, {sync: stuck});
  await stuck.area().set({});
  await settle(200);
  assert.equal(stored.sites['aaa.com'], true);
});
test('the background stays awake for the one-minute retry after syncing too often', async () => {
  const cloud = account();
  const {chrome, calls, stored} = load({version: 2, sync: true, syncPending: true, sites: {'a.com': false}}, {sync: cloud, holdPushes: true});
  await settle(5);
  const write = chrome.storage.sync.set;
  chrome.storage.sync.set = async () => { throw Error('MAX_WRITE_OPERATIONS_PER_MINUTE exceeded'); };
  assert.match((await syncNow(chrome)).error, /trying again in a minute/);
  assert.equal(calls.awake.size, 1);
  chrome.storage.sync.set = write;
  await syncNow(chrome);
  await settle(5);
  assert.equal(calls.awake.size, 0, 'and may sleep again afterwards');
  assert.equal(stored.syncPending, undefined);
});
test('text of a run that fails is offered back until the next run finishes', async () => {
  const {chrome} = load({typing: {cps: 0, countdown: 0, exact: true}}, {firefox: true});
  chrome.tabs.get = async () => ({id: 5, active: true, url: 'https://example.com/'});
  let field = false;
  chrome.tabs.sendMessage = async (id, message) => message.type === 'typing-claim' ? (field ? {ok: true, frameId: 0} : null) : {ok: true};
  const ask = (message, url = 'chrome-extension://ext/popup.html') => new Promise(r => { if (chrome.runtime.onMessage.listeners[0](message, {id: 'ext', url}, r) !== true) setTimeout(() => r(undefined), 5); });
  const finished = async () => { for (let i = 0; i < 100; i++) { const s = await ask({type: 'typing-status'}); if (!['countdown', 'typing'].includes(s.state)) return s; await settle(5); } };
  await ask({type: 'typing-start', tabId: 5, text: 'long essay'});
  let status = await finished();
  assert.equal(status.state, 'error');
  assert.equal(status.held, true);
  assert.equal((await ask({type: 'typing-text'})).text, 'long essay');
  assert.equal(await ask({type: 'typing-text'}, 'https://example.com/'), undefined, 'never given to a page');
  field = true;
  await ask({type: 'typing-start', tabId: 5, text: 'long essay'});
  status = await finished();
  assert.equal(status.state, 'done');
  assert.equal(status.held, false);
  assert.equal((await ask({type: 'typing-text'})).text, '');
});

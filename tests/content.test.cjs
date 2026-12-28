const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const plain = value => JSON.parse(JSON.stringify(value));
const source = fs.readFileSync('extension/settings.js', 'utf8') + '\n' + fs.readFileSync('extension/content.js', 'utf8');
async function harness(initial = {}, hostname = 'example.com') {
  const listeners = {};
  const sent = [];
  let update, onMessage;
  const document = { adoptedStyleSheets: [], documentElement: {}, querySelector: () => null, querySelectorAll: () => [], styleSheets: [] };
  const window = {addEventListener(type, callback) {(listeners[type] ??= []).push(callback);}, removeEventListener() {}, dispatchEvent() {}};
  window.top = window;
  const context = vm.createContext({
    location: {hostname}, document, window, getComputedStyle: () => ({userSelect: 'none'}), CustomEvent: class {}, MutationObserver: class {observe(){} disconnect(){}},
    CSSStyleSheet: class {replaceSync(css) {this.css = css;}},
    chrome: {
      runtime: {sendMessage: async message => {sent.push(message);}, onMessage: {addListener(fn) {onMessage = fn;}}},
      storage: {local: {get: async () => ({...initial})}, onChanged: {addListener(fn) {update = fn;}}}
    }
  });
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  const blockSelection = () => listeners.pointerdown.forEach(fn => fn({type:'pointerdown', target:{nodeType:1, closest:() => null}}));
  return {context, document, update, sent, blockSelection,
    message: message => new Promise(resolve => onMessage(message, {}, resolve)),
    stats: () => new Promise(resolve => onMessage({type:'copycat-stats'}, {}, resolve)),
    event(type, extra = {}) {
      let stopped = false;
      const event = {type, ...extra, stopImmediatePropagation() {stopped = true;}, preventDefault() {throw Error('Native default action must survive');}};
      for (const listener of listeners[type]) listener(event);
      return stopped;
    }};
}
test('right-click is left alone by default; the other switches start on', async () => {
  const h = await harness();
  assert.equal(h.event('contextmenu'), false);
  for (const type of ['copy','paste','selectstart']) assert.equal(h.event(type), true);
});
test('restores clipboard, selection, right-click and native shortcuts', async () => {
  const h = await harness({version:2, menu:true});
  for (const type of ['copy','cut','paste','contextmenu','selectstart','dragstart']) assert.equal(h.event(type), true);
  for (const key of ['c','x','v','a']) {
    assert.equal(h.event('keydown', {key,ctrlKey:true}), true);
    assert.equal(h.event('keydown', {key,metaKey:true}), true);
  }
  assert.equal(h.event('keydown', {key:'s',ctrlKey:true}), false);
  assert.equal(h.event('keydown', {key:'v'}), false);
  assert.equal(h.event('keydown', {key:'v',ctrlKey:true,altKey:true}), false);
  // With Shift, only paste-without-formatting is a clipboard shortcut.
  assert.equal(h.event('keydown', {key:'V',ctrlKey:true,shiftKey:true}), true);
  assert.equal(h.event('keydown', {key:'C',ctrlKey:true,shiftKey:true}), false);
  // Selection CSS waits until the page is seen blocking selection.
  assert.equal(h.document.adoptedStyleSheets.length, 0);
  h.blockSelection();
  assert.equal(h.document.adoptedStyleSheets.length, 1);
  assert.deepEqual(plain(h.sent.at(-1)), {type:'site-state', enabled:true});
});
test('each feature can be toggled independently and updates live', async () => {
  const h = await harness({version:2, copy:false, menu:true});
  h.blockSelection();
  assert.equal(h.event('copy'),false);
  assert.equal(h.event('paste'),true);
  assert.equal(h.event('contextmenu'),true);
  assert.equal(h.document.adoptedStyleSheets.length,1);
  h.update({copy:{newValue:true},paste:{newValue:false},menu:{newValue:false},select:{newValue:false}},'local');
  assert.equal(h.event('copy'),true);
  assert.equal(h.event('paste'),false);
  assert.equal(h.event('contextmenu'),false);
  assert.equal(h.event('selectstart'),false);
  assert.equal(h.event('keydown',{key:'a',metaKey:true}),false);
  assert.equal(h.document.adoptedStyleSheets.length,0);
});
test('v1 copy switch migrates to copy, select and right-click', async () => {
  const h = await harness({copy:false, paste:true, sites:{}});
  assert.equal(h.event('copy'),false);
  assert.equal(h.event('contextmenu'),false);
  assert.equal(h.event('selectstart'),false);
  assert.equal(h.event('paste'),true);
  assert.equal(h.document.adoptedStyleSheets.length,0);
});
test('site opt-out restores behavior and preserves other stylesheets', async () => {
  const h = await harness();
  const foreign = {};
  h.document.adoptedStyleSheets.push(foreign);
  h.blockSelection();
  assert.equal(h.document.adoptedStyleSheets.length,2);
  h.update({sites:{newValue:{'example.com':false}}},'local');
  assert.equal(h.event('copy'),false);
  assert.equal(h.event('paste'),false);
  assert.equal(h.document.adoptedStyleSheets.length,1);
  assert.equal(h.document.adoptedStyleSheets[0],foreign);
  assert.deepEqual(plain(h.sent.at(-1)), {type:'site-state', enabled:false});
  h.update({sites:{newValue:{'other.com':false}}},'local');
  assert.equal(h.event('copy'),true);
  // Sync and update bookkeeping in the same storage doesn't touch pages.
  const sent = h.sent.length;
  h.update({syncInfo:{newValue:{at:1}},updateInfo:{newValue:{}}},'local');
  assert.equal(h.sent.length, sent);
});
test('domain rules cover subdomains; specific rules and per-feature overrides win', async () => {
  const h = await harness({sites:{'example.com':false}}, 'docs.example.com');
  assert.equal(h.event('copy'),false);
  h.update({sites:{newValue:{'example.com':false,'docs.example.com':true}}},'local');
  assert.equal(h.event('copy'),true);
  h.update({sites:{newValue:{'example.com':{paste:false}}}},'local');
  assert.equal(h.event('copy'),true);
  assert.equal(h.event('paste'),false);
  const other = await harness({sites:{'example.com':false}}, 'notexample.com');
  assert.equal(other.event('copy'),true);
});
test('custom editor clipboard and shortcut handlers are preserved', async () => {
  const h = await harness();
  const target = {closest: () => ({matches: () => false})};
  for (const type of ['copy','cut','paste','selectstart','contextmenu']) {
    assert.equal(h.event(type,{target}), false);
  }
  assert.equal(h.event('keydown',{target,key:'v',ctrlKey:true}),false);
});
test('reports what was shielded on the page', async () => {
  const h = await harness({version:2, menu:true});
  h.event('copy'); h.event('copy'); h.event('contextmenu'); h.event('keydown',{key:'v',ctrlKey:true});
  const info = await h.stats();
  assert.equal(info.ready, true);
  assert.deepEqual(plain(info.stats), {copy:2, select:0, menu:1, paste:1, plain:0, editor:0, autofill:0, reveal:0});
  assert.deepEqual(plain(info.blockers), {listeners:{}, inline:0, css:0, autocomplete:0, hiddenSelection:0});
});
test('plain-text cleanup removes invisible characters and stray whitespace', async () => {
  const h = await harness();
  assert.equal(h.context.__copycatTest.clean('  Zero\u200Bwidth\u00A0soft\u00ADhyphen  \n\n\n\nnext line   '), 'Zerowidth softhyphen\n\nnext line');
  // Joiners are padding in English but spelling in emoji, Persian and Hindi.
  const clean = h.context.__copycatTest.clean;
  assert.equal(clean('pa\u200Dss\u200Cword \u200D1\u200C2'), 'password 12');
  for (const text of ['👨\u200D👩\u200D👧', '🏳️\u200D🌈', 'می\u200Cخواهم', 'क्\u200Dष']) assert.equal(clean(text), text);
});
test('settings normalize junk input and estimate typing time', () => {
  const context = {};
  vm.runInNewContext(fs.readFileSync('extension/settings.js','utf8'), context);
  const S = context.CopycatSettings;
  const s = S.normalize({copy:'yes', typing:{cps:999, countdown:7}, sites:{'a.com':{enabled:false, bogus:1}, 'b.com':'x'}, theme:'neon'});
  assert.equal(s.copy, true);
  assert.equal(s.typing.cps, 12);
  assert.equal(s.typing.countdown, 5);
  assert.deepEqual(plain(s.sites), {'a.com':{enabled:false}});
  assert.equal(s.theme, 'system');
  assert.deepEqual(plain(S.lineage('a.b.example.co')), ['example.co', 'b.example.co', 'a.b.example.co']);
  assert.deepEqual(plain(S.lineage('127.0.0.1')), ['127.0.0.1']);
  assert.equal(S.estimate(120, 12), 'about 10s');
  assert.equal(S.estimate(1200, 12), 'about 1m 40s');
  assert.equal(S.estimate(5, 0), 'about a second');
  assert.equal(S.setRule(s, 'a.com', 'enabled', undefined)['a.com'], undefined);
  assert.deepEqual(plain(S.setRule(s, 'c.com', 'paste', false)['c.com']), {paste:false});
});
test('copying a selection as plain text keeps its indentation and blank lines', async () => {
  const h = await harness();
  const code = '    def f():\n        return 1\n\n\n    x = 2\n';
  const sent = [];
  h.context.getSelection = () => code.replace('return', 'ret\u200Burn').replace('x =', 'x\u00A0=');
  h.document.createElement = () => ({style: {}, attachShadow: () => ({firstChild: {}}), remove() {}});
  h.document.documentElement.append = () => {};
  Object.assign(h.context, {setTimeout: () => 0, clearTimeout() {}, navigator: {clipboard: {writeText: async text => { sent.push(text); }}}});
  await h.message({type: 'copy-plain'});
  assert.deepEqual(sent, [code]);
});

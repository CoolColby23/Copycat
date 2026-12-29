'use strict';
const { normalize, effective, inherited, setRule, supportedUrl, speedLabel, estimate, applyTheme, SPEEDS, FEATURES } = CopycatSettings;
const $ = id => document.getElementById(id);
let tab;
let host;
let settings = normalize();
let scope = 'global';
let typingState = { state: 'idle' };
let snippets = [];
const KIND_LABEL = { copy: 'copy', select: 'select', menu: 'right-click', paste: 'paste', plain: 'plain-text paste', editor: 'editor paste', autofill: 'autofill field', reveal: 'invisible selection' };

try { $('version').textContent = `v${chrome.runtime.getManifest().version}`; } catch { /* test page */ }
// Show the picker's real shortcut, which people can change in chrome://extensions/shortcuts.
chrome.commands?.getAll?.().then(commands => {
  for (const [id, name] of [['pick', 'pick-text'], ['area', 'copy-area']]) {
    const key = commands.find(command => command.name === name)?.shortcut;
    $(id).title = key ? `Shortcut: ${key}` : 'Tip: set a shortcut in Copycat settings › Customize shortcuts';
  }
}, () => {});
for (const cps of SPEEDS) $('speed').append(new Option(speedLabel(cps), cps));

function display() {
  applyTheme(settings.theme);
  if (!host) {
    // No website here, but the switches for everywhere still apply.
    for (const key of FEATURES) $(key).checked = settings[key];
    $('speed').value = settings.typing.cps;
    updateMeta();
    renderSnippets();
    return;
  }
  const rules = effective(settings, host);
  const own = settings.sites[host];
  $('enabled').checked = rules.enabled;
  $('state').textContent = rules.enabled ? 'Copycat is on' : 'Copycat is off';
  const inherited = rules.from.enabled && rules.from.enabled !== host ? ` Rule from ${rules.from.enabled}.` : '';
  if (!$('status').dataset.locked) $('status').textContent = (rules.enabled ? 'Native shortcuts, a little more freedom.' : 'This site uses its original behavior.') + inherited;
  for (const key of FEATURES) {
    $(key).checked = scope === 'site' ? rules[key] : settings[key];
    $(key).closest('.control').classList.toggle('custom', scope === 'global' && rules.from[key] !== undefined);
    $(key).closest('.control').classList.toggle('muted', !rules.enabled);
  }
  const hasOverrides = typeof own === 'object';
  $('reset-site').hidden = !hasOverrides;
  $('scope-hint').textContent = scope === 'site'
    ? `Changes apply only to ${host}.`
    : hasOverrides ? 'This site has its own rules (marked •). Others follow these.' : 'Changes apply on every site without its own rule.';
  $('speed').value = settings.typing.cps;
  updateMeta();
  renderSnippets();
}
function updateMeta() {
  const count = [...$('type-text').value].length;
  const time = estimate(count, settings.typing.cps);
  $('type-meta').textContent = `${count.toLocaleString('en-US')} / 20,000 characters${time ? ` · ${time}` : ''}${settings.typing.countdown ? ` · ${settings.typing.countdown}s countdown` : ''}`;
  $('type-start').textContent = settings.typing.countdown ? `Start in ${settings.typing.countdown} seconds` : 'Start now';
}
async function save(changes) {
  try {
    await chrome.storage.local.set({ version: 2, ...changes });
    Object.assign(settings, changes);
    display();
    $('error').textContent = '';
  } catch (error) { $('error').textContent = `Could not save settings: ${error.message}`; }
}
async function loadStats() {
  try {
    const info = await chrome.tabs.sendMessage(tab.id, { type: 'copycat-stats' }, { frameId: 0 });
    if (!info) throw Error('no response');
    const parts = Object.entries(info.stats).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${KIND_LABEL[k]}`);
    const lines = [];
    const b = info.blockers || {};
    const found = Object.entries(b.listeners || {}).map(([k, n]) => `${n} ${KIND_LABEL[k]}`);
    if (b.inline) found.push(`${b.inline} inline handler${b.inline === 1 ? '' : 's'}`);
    if (b.css) found.push(`${b.css} no-select style${b.css === 1 ? '' : 's'}`);
    if (b.hiddenSelection) found.push(`${b.hiddenSelection} invisible-selection style${b.hiddenSelection === 1 ? '' : 's'}`);
    if (b.autocomplete) found.push(`${b.autocomplete} autocomplete-off field${b.autocomplete === 1 ? '' : 's'}`);
    lines.push(found.length ? `Restrictions found: ${found.join(' · ')}.` : 'No copy restrictions detected on this page.');
    if (parts.length) lines.push(`Shielded: ${parts.join(' · ')}.`);
    if (info.editors.length) lines.push(`Editor: ${info.editors.join(', ')} (paste adapter on).`);
    $('details').textContent = lines.join(' ');
    $('details').hidden = false;
  } catch {
    // The content script is missing when the tab loaded before install/update.
    $('details').textContent = 'Copycat is not running in this tab yet. Reload the page to activate it.';
    $('details').hidden = false;
    $('details').classList.add('warn');
    $('reload').classList.add('attention');
  }
}
async function init() {
  try {
    settings = normalize(await chrome.storage.local.get(null));
    applyTheme(settings.theme);
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = supportedUrl(tab?.url);
    $('speed').disabled = false;
    if (!url) {
      $('site').textContent = 'A little out of reach';
      $('status').textContent = 'Open a regular website. Your browser protects its internal pages and add-on store.';
      $('status').dataset.locked = '1';
      // "This site" may have been picked while this was loading.
      scope = 'global';
      document.querySelector('input[name="scope"][value="global"]').checked = true;
      document.querySelector('input[name="scope"][value="site"]').disabled = true;
      for (const key of FEATURES) $(key).disabled = false;
      display();
      return;
    }
    host = url.hostname;
    $('site').textContent = host;
    display();
    for (const id of ['enabled', ...FEATURES, 'reload', 'pick', 'area', 'type-start']) $(id).disabled = false;
    loadStats();
  } catch (error) { $('error').textContent = `Could not load this page: ${error.message}`; }
}

$('enabled').addEventListener('change', () => save({ sites: setRule(settings, host, 'enabled', $('enabled').checked) }));
for (const key of FEATURES) {
  $(key).addEventListener('change', () => {
    if (scope === 'site') {
      const value = $(key).checked;
      // Store only differences from what the site would get anyway (a parent
      // domain's rule or the global switch) to keep rules tidy.
      save({ sites: setRule(settings, host, key, value === inherited(settings, host, key) ? undefined : value) });
    } else save({ [key]: $(key).checked });
  });
}
for (const radio of document.querySelectorAll('input[name="scope"]')) {
  radio.addEventListener('change', () => { scope = radio.value; display(); });
}
$('reset-site').addEventListener('click', () => {
  const rule = settings.sites[host];
  const sites = { ...settings.sites };
  if (typeof rule === 'object' && typeof rule.enabled === 'boolean') sites[host] = rule.enabled; else delete sites[host];
  save({ sites });
});
$('speed').addEventListener('change', () => save({ typing: { ...settings.typing, cps: Number($('speed').value) } }));
$('options').addEventListener('click', () => chrome.runtime.openOptionsPage?.());
$('reload').addEventListener('click', async () => {
  try { await chrome.tabs.reload(tab.id); window.close(); }
  catch (error) { $('error').textContent = error.message; }
});
$('type-text').addEventListener('input', () => { updateMeta(); $('snippet-save').disabled = !$('type-text').value.trim(); });
$('pick').addEventListener('click', async () => {
  try { await chrome.tabs.sendMessage(tab.id, { type: 'start-picker' }, { frameId: 0 }); window.close(); }
  catch { $('error').textContent = 'Reload the page first, then try the picker again.'; }
});
// Opening the popup lets Copycat take the screenshot this needs (activeTab).
$('area').addEventListener('click', async () => {
  let reply;
  try { reply = await chrome.tabs.sendMessage(tab.id, { type: 'start-area' }, { frameId: 0 }); }
  catch { $('error').textContent = 'Reload the page first, then try again.'; return; }
  if (reply?.ok) window.close();
  else $('error').textContent = "Couldn't start the area selector on this page. Reload it, then try again.";
});

// Opt-in update checks: the background checks at most once a day.
chrome.runtime.sendMessage({ type: 'update-status' }).then(info => {
  if (!info?.available) return;
  const link = $('update');
  link.textContent = `Copycat ${info.latest} is available. `;
  const more = document.createElement('span');
  more.textContent = 'Get it ›';
  link.append(more);
  link.href = info.url || '#';
  link.hidden = false;
  link.addEventListener('click', event => { event.preventDefault(); if (info.url) chrome.tabs.create({ url: info.url }); });
}, () => {});

// ---- Snippets: chrome.storage.session lives in memory and clears when the
// browser closes. Nothing is written to disk or exported.
const session = chrome.storage?.session;
function renderSnippets() {
  $('snippets-box').hidden = !settings.snippets || !session;
  const list = $('snippets');
  // Rebuilding the list would drop keyboard focus from its buttons.
  const focused = [...list.querySelectorAll('button')].indexOf(document.activeElement);
  list.replaceChildren();
  if (!snippets.length) {
    const none = document.createElement('li'); none.className = 'none'; none.textContent = 'Saved text appears here.'; list.append(none);
  }
  snippets.forEach((text, index) => {
    const item = document.createElement('li');
    const use = document.createElement('button');
    use.textContent = text.split('\n')[0].slice(0, 40) || '(blank line)';
    use.title = text.slice(0, 300);
    use.addEventListener('click', () => { $('type-text').value = text; updateMeta(); $('type-text').focus(); });
    const remove = document.createElement('button');
    remove.className = 'remove'; remove.textContent = '×'; remove.setAttribute('aria-label', `Delete snippet ${index + 1}`);
    remove.addEventListener('click', async () => { snippets.splice(index, 1); await session.set({ snippets }); renderSnippets(); });
    item.append(use, remove);
    list.append(item);
  });
  if (focused >= 0) {
    // After a delete, the same place holds the next snippet's delete button.
    const now = list.querySelectorAll('button');
    (now[Math.min(focused, now.length - 1)] || $('snippets-title')).focus();
  }
}
$('snippet-save').addEventListener('click', async () => {
  const text = $('type-text').value;
  if (!text.trim()) return;
  snippets = [text, ...snippets.filter(item => item !== text)].slice(0, 8);
  await session.set({ snippets });
  renderSnippets();
});
session?.get({ snippets: [] }).then(value => { snippets = Array.isArray(value.snippets) ? value.snippets : []; renderSnippets(); }, () => {});
$('type-text').addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !$('type-start').disabled) { event.preventDefault(); $('type-start').click(); }
});

// Screen readers hear when a run changes state and each quarter of the way,
// not every character.
let announced = '';
function announce(progress) {
  const quarter = progress.state === 'typing' && progress.total ? Math.floor(progress.sent / progress.total * 4) * 25 : 0;
  const key = `${progress.state} ${quarter}`;
  if (progress.state === 'idle' || key === announced) return;
  announced = key;
  $('type-live').textContent = progress.state === 'typing' ? (quarter ? `${quarter}% typed` : 'Typing started') : progress.message;
}
function showTyping(progress) {
  if (!progress) return;
  typingState = progress;
  const running = ['countdown', 'typing'].includes(progress.state);
  $('type-start').disabled = !host || running;
  $('type-stop').disabled = !running;
  if (progress.state !== 'idle') {
    let message = progress.message;
    if (progress.state === 'typing' && progress.cps) message += ` ${progress.eta}s left.`;
    if (progress.state === 'typing' && progress.editor) message += ` ${progress.editor} exact mode.`;
    $('type-status').textContent = message;
  }
  announce(progress);
  $('type-restore').hidden = !progress.held || running;
  $('progress').hidden = !(running || progress.state === 'done') || !progress.total;
  const percent = progress.total ? Math.round(progress.sent / progress.total * 100) : 0;
  $('progress').setAttribute('aria-valuenow', percent);
  $('progress-bar').style.width = `${percent}%`;
}
$('type-start').addEventListener('click', async () => {
  $('type-start').disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: 'typing-start', tabId: tab.id, text: $('type-text').value });
    if (!result?.ok) throw Error(result?.message || 'Could not start typing.');
    $('type-text').value = '';
    window.close();
  } catch (error) { $('type-status').textContent = $('type-live').textContent = error.message; $('type-start').disabled = !host; }
});
// Puts back the text of a run that failed or was stopped, ahead of anything
// typed here since.
$('type-restore').addEventListener('click', async () => {
  let text;
  $('type-restore').disabled = true; // A second click would add the text twice.
  try { text = (await chrome.runtime.sendMessage({ type: 'typing-text' }))?.text; }
  catch { $('type-status').textContent = $('type-live').textContent = 'Could not restore the text. Try again.'; return; }
  finally { $('type-restore').disabled = false; }
  $('type-restore').hidden = true;
  if (!text) return;
  const draft = $('type-text').value;
  $('type-text').value = draft.trim() ? `${text}\n${draft}` : text;
  updateMeta();
  $('snippet-save').disabled = !$('type-text').value.trim();
  $('type-text').focus();
});
$('type-stop').addEventListener('click', async () => {
  showTyping(await chrome.runtime.sendMessage({ type: 'typing-stop' }));
});
// Live progress over a port; falls back to a single status request.
try {
  const port = chrome.runtime.connect({ name: 'typing' });
  port.onMessage.addListener(showTyping);
} catch {
  chrome.runtime.sendMessage({ type: 'typing-status' }).then(showTyping, () => {});
}
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== 'local') return;
  const next = { ...settings };
  for (const [key, change] of Object.entries(changes)) next[key] = change.newValue;
  settings = normalize(next);
  display();
});
init();

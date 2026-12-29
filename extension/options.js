'use strict';
const { normalize, setRule, speedLabel, applyTheme, SPEEDS, FEATURES, DEFAULTS } = CopycatSettings;
const $ = id => document.getElementById(id);
const NAMES = { enabled: 'on', copy: 'copy', select: 'select', menu: 'right-click', paste: 'paste', plain: 'plain paste', autofill: 'autofill' };
let settings = normalize();
let savedTimer;
for (const cps of SPEEDS) $('cps').append(new Option(speedLabel(cps), cps));
try { $('version').textContent = `v${chrome.runtime.getManifest().version}`; } catch { /* test page */ }

function render() {
  applyTheme(settings.theme);
  for (const key of FEATURES) $(key).checked = settings[key];
  $('cps').value = settings.typing.cps;
  $('countdown').value = settings.typing.countdown;
  $('exact').checked = settings.typing.exact;
  $('snippets').checked = settings.snippets;
  $('theme').value = settings.theme;
  $('updates').checked = settings.updates;
  const list = $('rules');
  // Rebuilding the list would drop keyboard focus from its Remove buttons.
  const removers = [...list.querySelectorAll('button')];
  const at = removers.indexOf(document.activeElement);
  const focused = removers[at]?.dataset.host;
  list.replaceChildren();
  const all = Object.keys(settings.sites).sort((a, b) => a.split('.').reverse().join('.').localeCompare(b.split('.').reverse().join('.')));
  const filter = $('rule-filter').value.trim().toLowerCase();
  const hosts = filter ? all.filter(host => host.includes(filter)) : all;
  $('rules-head').hidden = all.length < 2 && !filter; // Never hide a filter that is in use.
  $('rule-count').textContent = filter ? `${hosts.length} of ${all.length} rules` : `${all.length} rules`;
  $('no-matches').hidden = !(filter && all.length && !hosts.length);
  for (const host of hosts) {
    const rule = settings.sites[host];
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'host'; name.textContent = host;
    item.append(name);
    const entries = typeof rule === 'boolean' ? [['enabled', rule]] : Object.entries(rule);
    for (const [key, value] of entries) {
      const pill = document.createElement('span');
      pill.className = `pill${value ? ' on' : ''}`;
      pill.textContent = key === 'enabled' ? (value ? 'ON' : 'OFF') : `${NAMES[key]} ${value ? 'on' : 'off'}`.toUpperCase();
      item.append(pill);
    }
    const remove = document.createElement('button');
    remove.className = 'secondary'; remove.textContent = 'Remove'; remove.dataset.host = host; remove.setAttribute('aria-label', `Remove rule for ${host}`);
    remove.addEventListener('click', () => { const sites = { ...settings.sites }; delete sites[host]; save({ sites }); });
    item.append(remove);
    list.append(item);
  }
  $('no-rules').hidden = all.length > 0;
  if (at >= 0) {
    const now = [...list.querySelectorAll('button')];
    (now.find(button => button.dataset.host === focused) || now[Math.min(at, now.length - 1)] || $('rules-title')).focus();
  }
}
// When something can't be stored, says so and puts the controls back to what is.
async function stored(work) {
  try { await work(); $('save-error').textContent = ''; return true; }
  catch (error) {
    $('saved').textContent = '';
    $('save-error').textContent = `Could not save settings: ${error.message}`;
    render();
    return false;
  }
}
async function save(changes) {
  if (!await stored(() => chrome.storage.local.set({ version: 2, ...changes }))) return false;
  settings = normalize({ ...settings, ...changes });
  render();
  $('saved').textContent = 'Saved';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { $('saved').textContent = ''; }, 1500);
  return true;
}
for (const key of FEATURES) $(key).addEventListener('change', () => save({ [key]: $(key).checked }));
$('cps').addEventListener('change', () => save({ typing: { ...settings.typing, cps: Number($('cps').value) } }));
$('countdown').addEventListener('change', () => save({ typing: { ...settings.typing, countdown: Number($('countdown').value) } }));
$('exact').addEventListener('change', () => save({ typing: { ...settings.typing, exact: $('exact').checked } }));
$('snippets').addEventListener('change', async () => {
  const snippets = $('snippets').checked;
  if (await save({ snippets }) && !snippets) await stored(async () => chrome.storage.session?.remove('snippets'));
});
$('theme').addEventListener('change', () => save({ theme: $('theme').value }));
function showUpdate(info) {
  if (!info) return;
  const when = info.checkedAt ? new Date(info.checkedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  let line = info.error ? `${info.error} ` : '';
  if (info.available) line += `Version ${info.latest} is available (you have ${info.current}).`;
  else if (info.latest) line += `You have the newest version (${info.current}).`;
  else if (!info.error) line += 'Never checked.';
  if (when) line += ` Last checked ${when}.`;
  $('update-line').textContent = line.trim();
  $('update-link').hidden = !(info.available && info.url);
  if (info.url) $('update-link').href = info.url;
}
$('updates').addEventListener('change', async () => {
  const updates = $('updates').checked;
  if (await save({ updates }) && updates) showUpdate(await chrome.runtime.sendMessage({ type: 'update-status' }));
});
$('check-now').addEventListener('click', async () => {
  $('check-now').disabled = true;
  $('update-line').textContent = 'Checking…';
  try { showUpdate(await chrome.runtime.sendMessage({ type: 'update-status', force: true })); }
  catch (error) { $('update-line').textContent = `Couldn't check: ${error.message}`; }
  $('check-now').disabled = false;
});
function showSync(info) {
  if (!info) return;
  $('sync').checked = Boolean(info.enabled);
  $('sync-now').disabled = !info.enabled;
  if (info.available === false) { $('sync').disabled = true; $('sync-line').textContent = "This browser doesn't support sync."; return; }
  if (!info.enabled) { $('sync-line').textContent = 'Off on this device.'; return; }
  const when = info.at ? new Date(info.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  if (info.error) $('sync-line').textContent = `${info.error}${when ? ` (${when})` : ''}`;
  else if (info.at) $('sync-line').textContent = `On. Last synced ${when}${info.bytes ? `, ${(info.bytes / 1024).toFixed(1)} KB of 100 KB used` : ''}.`;
  else $('sync-line').textContent = 'On. Syncing…';
}
const refreshSync = () => chrome.runtime.sendMessage?.({ type: 'sync-status' })?.then(showSync, () => {});
$('sync').addEventListener('change', async () => {
  const on = $('sync').checked;
  if (!await stored(() => on ? chrome.storage.local.set({ sync: true }) : chrome.storage.local.remove(['sync', 'syncInfo', 'syncPending', 'syncJoining', 'syncBase']))) $('sync').checked = !on;
  refreshSync();
});
$('sync-now').addEventListener('click', async () => {
  $('sync-now').disabled = true;
  $('sync-line').textContent = 'Syncing…';
  try { showSync(await chrome.runtime.sendMessage({ type: 'sync-now' })); }
  catch (error) { $('sync-line').textContent = `Sync failed: ${error.message}`; }
  $('sync-now').disabled = !$('sync').checked;
});
refreshSync();
$('update-link').addEventListener('click', event => { event.preventDefault(); chrome.tabs.create({ url: $('update-link').href }); });
chrome.runtime.sendMessage?.({ type: 'update-status' })?.then(showUpdate, () => {});
CopycatSettings.applyBrowser();
$('shortcuts').addEventListener('click', async () => {
  const help = await CopycatSettings.openShortcuts();
  $('shortcuts-help').textContent = help;
  $('shortcuts-help').hidden = !help;
});
$('rule-filter').addEventListener('input', render);
function parseHost(raw) {
  let value = raw.trim().toLowerCase().replace(/^([a-z]+:\/\/)?\*\./, '$1');
  if (!value) return null;
  // The URL parser also handles ports and turns bücher.de into its xn-- form.
  try { value = new URL(value.includes('://') ? value : `https://${value}`).hostname; } catch { return null; }
  value = value.replace(/\.$/, '');
  return /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(value) || /^\[[0-9a-f:]+\]$/.test(value) ? value : null;
}
// A rule covers a name and everything under it, which surprises for names that
// aren't one site. It's still added: "wiki" can be a real address on a network.
function ruleNote(host) {
  if (!host.includes('.') && host !== 'localhost' && !host.startsWith('[')) return `Added. This rule covers only the address “${host}” itself, not sites that end in .${host}.`;
  if (/^(ac|co|com|edu|go|gob|gov|mil|ne|net|or|org)\.[a-z]{2}$/.test(host)) return `Added. This rule covers every site that ends in .${host}. For one site, use its full name, such as example.${host}.`;
  return '';
}
$('add-rule').addEventListener('submit', async event => {
  event.preventDefault();
  $('rule-note').hidden = true;
  const typed = $('rule-host').value;
  const host = parseHost(typed);
  if (!host) { $('rule-error').textContent = 'Enter a domain such as example.com or a page URL.'; return; }
  $('rule-error').textContent = '';
  if (!await save({ sites: setRule(settings, host, 'enabled', $('rule-state').value === 'on') })) return;
  if ($('rule-host').value === typed) $('rule-host').value = ''; // Not one typed while this saved.
  $('rule-note').textContent = ruleNote(host);
  $('rule-note').hidden = !$('rule-note').textContent;
});
$('export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ app: 'copycat', ...settings }, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `copycat-settings-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
$('import-button').addEventListener('click', () => $('import').click());
$('import').addEventListener('change', async () => {
  const file = $('import').files[0];
  $('import').value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || typeof data !== 'object' || data.app !== 'copycat') throw Error('This is not a Copycat settings file.');
    const { app, ...rest } = data;
    await save(normalize({ version: 2, ...rest }));
    $('backup-error').textContent = '';
  } catch (error) { $('backup-error').textContent = `Import failed: ${error.message}`; }
});
$('reset').addEventListener('click', async () => {
  if (!confirm('Reset all Copycat settings and site rules?')) return;
  if (!await stored(async () => { await chrome.storage.local.clear(); await chrome.storage.session?.remove('snippets'); })) return;
  await save(normalize(DEFAULTS));
});
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== 'local') return;
  if ('sync' in changes || 'syncInfo' in changes) refreshSync();
  const next = { ...settings };
  for (const [key, change] of Object.entries(changes)) next[key] = change.newValue;
  settings = normalize(next);
  render();
});
chrome.storage.local.get(null).then(value => { settings = normalize(value); render(); });

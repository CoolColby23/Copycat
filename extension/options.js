'use strict';
const { normalize, setRule, speedLabel, applyTheme, SPEEDS, FEATURES, DEFAULTS } = CopycatSettings;
const $ = id => document.getElementById(id);
const NAMES = { enabled: 'on', copy: 'copy', select: 'select', menu: 'right-click', paste: 'paste', autofill: 'autofill' };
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
  const list = $('rules');
  list.replaceChildren();
  const hosts = Object.keys(settings.sites).sort((a, b) => a.split('.').reverse().join('.').localeCompare(b.split('.').reverse().join('.')));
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
    remove.className = 'secondary'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove rule for ${host}`);
    remove.addEventListener('click', () => { const sites = { ...settings.sites }; delete sites[host]; save({ sites }); });
    item.append(remove);
    list.append(item);
  }
  $('no-rules').hidden = hosts.length > 0;
}
async function save(changes) {
  await chrome.storage.local.set({ version: 2, ...changes });
  settings = normalize({ ...settings, ...changes });
  render();
  $('saved').textContent = 'Saved';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { $('saved').textContent = ''; }, 1500);
}
for (const key of FEATURES) $(key).addEventListener('change', () => save({ [key]: $(key).checked }));
$('cps').addEventListener('change', () => save({ typing: { ...settings.typing, cps: Number($('cps').value) } }));
$('countdown').addEventListener('change', () => save({ typing: { ...settings.typing, countdown: Number($('countdown').value) } }));
$('exact').addEventListener('change', () => save({ typing: { ...settings.typing, exact: $('exact').checked } }));
$('snippets').addEventListener('change', async () => {
  if (!$('snippets').checked) await chrome.storage.session?.remove('snippets');
  save({ snippets: $('snippets').checked });
});
$('theme').addEventListener('change', () => save({ theme: $('theme').value }));
$('shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
function parseHost(raw) {
  let value = raw.trim().toLowerCase();
  if (!value) return null;
  try { if (value.includes('/')) value = new URL(value.includes('://') ? value : `https://${value}`).hostname; } catch { return null; }
  value = value.replace(/^\*\./, '').replace(/\.$/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(value) || /^\[[0-9a-f:]+\]$/.test(value) ? value : null;
}
$('add-rule').addEventListener('submit', event => {
  event.preventDefault();
  const host = parseHost($('rule-host').value);
  if (!host) { $('rule-error').textContent = 'Enter a domain such as example.com or a page URL.'; return; }
  $('rule-error').textContent = '';
  $('rule-host').value = '';
  save({ sites: setRule(settings, host, 'enabled', $('rule-state').value === 'on') });
});
$('export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ app: 'copycat', ...settings }, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `copycat-settings-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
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
  await chrome.storage.local.clear();
  await save(normalize(DEFAULTS));
});
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== 'local') return;
  const next = { ...settings };
  for (const [key, change] of Object.entries(changes)) next[key] = change.newValue;
  settings = normalize(next);
  render();
});
chrome.storage.local.get(null).then(value => { settings = normalize(value); render(); });

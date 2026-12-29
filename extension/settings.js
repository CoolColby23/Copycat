// Shared settings model for the content script, service worker, popup and
// options page. Plain script (no modules) so every context can load it.
(() => {
  'use strict';
  if (globalThis.CopycatSettings) return;
  const FEATURES = ['copy', 'select', 'menu', 'paste', 'plain', 'autofill'];
  const SPEEDS = [5, 8, 12, 20, 30, 45, 60, 100, 0]; // characters/second; 0 = instant
  const DEFAULTS = Object.freeze({
    version: 2,
    copy: true, select: true, menu: false, paste: true, plain: false, autofill: false,
    sites: {},
    typing: { cps: 12, countdown: 5, exact: true },
    theme: 'system',
    snippets: true,
    updates: false
  });
  const bool = (value, fallback) => typeof value === 'boolean' ? value : fallback;
  function normalize(raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    // v1 stored one "copy" switch that also covered selection and right-click.
    const legacyCopy = raw.version === undefined && raw.copy === false;
    const typing = raw.typing && typeof raw.typing === 'object' ? raw.typing : {};
    const sites = {};
    if (raw.sites && typeof raw.sites === 'object') {
      for (const [host, rule] of Object.entries(raw.sites)) {
        if (typeof rule === 'boolean') sites[host] = rule;
        else if (rule && typeof rule === 'object') {
          const clean = {};
          for (const key of ['enabled', ...FEATURES]) if (typeof rule[key] === 'boolean') clean[key] = rule[key];
          if (Object.keys(clean).length) sites[host] = clean;
        }
      }
    }
    const cps = Number(typing.cps);
    const countdown = Number(typing.countdown);
    return {
      version: 2,
      copy: bool(raw.copy, true),
      select: bool(raw.select, !legacyCopy),
      menu: bool(raw.menu, false), // Off by default: few sites block right-click.
      paste: bool(raw.paste, true),
      plain: bool(raw.plain, false),
      autofill: bool(raw.autofill, false),
      sites,
      typing: {
        cps: SPEEDS.includes(cps) ? cps : DEFAULTS.typing.cps,
        countdown: [0, 3, 5, 10].includes(countdown) ? countdown : DEFAULTS.typing.countdown,
        exact: bool(typing.exact, true)
      },
      theme: ['system', 'light', 'dark'].includes(raw.theme) ? raw.theme : 'system',
      snippets: bool(raw.snippets, true),
      updates: bool(raw.updates, false)
    };
  }
  // Hostname and each parent domain, most general first: example.com, www.example.com.
  function lineage(host) {
    host = String(host || '').toLowerCase();
    if (/^[\d.]+$/.test(host) || host.includes(':')) return host ? [host] : []; // IP addresses
    const parts = host.split('.').filter(Boolean);
    const chain = [];
    for (let i = parts.length - 1; i >= 0; i--) chain.push(parts.slice(i).join('.'));
    return chain.filter(name => name.includes('.') || name === parts.join('.'));
  }
  const asRule = rule => typeof rule === 'boolean' ? { enabled: rule } : rule || {};
  // Most specific rule wins per key. A rule on example.com covers its subdomains.
  function effective(settings, host) {
    const result = { enabled: true, from: {} };
    for (const key of FEATURES) result[key] = settings[key];
    for (const name of lineage(host)) {
      const rule = asRule(settings.sites[name]);
      for (const key of ['enabled', ...FEATURES]) {
        if (typeof rule[key] === 'boolean') { result[key] = rule[key]; result.from[key] = name; }
      }
    }
    return result;
  }
  // A rule that only turns Copycat on or off is stored as that one switch.
  const packRule = rule => Object.keys(rule).length === 1 && 'enabled' in rule ? rule.enabled : rule;
  function setRule(settings, host, key, value) {
    const sites = { ...settings.sites };
    const rule = { ...asRule(sites[host]) };
    if (value === undefined) delete rule[key]; else rule[key] = value;
    if (!Object.keys(rule).length) delete sites[host];
    else sites[host] = packRule(rule);
    return sites;
  }
  // What a site would get for `key` without its own rule: a parent domain's
  // rule, or the global switch.
  function inherited(settings, host, key) {
    const sites = { ...settings.sites };
    delete sites[host];
    return effective({ ...settings, sites }, host)[key];
  }
  function supportedUrl(raw) {
    try {
      const url = new URL(raw);
      if (!['http:', 'https:'].includes(url.protocol)) return null;
      if (url.hostname === 'chromewebstore.google.com' || (url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'))) return null;
      // Firefox keeps extensions off its add-ons site.
      if (url.hostname === 'addons.mozilla.org') return null;
      return url;
    } catch { return null; }
  }
  // Compares "2.10.0" with "v2.9" numerically: negative, zero or positive.
  function compareVersions(a, b) {
    const parts = value => String(value || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const x = parts(a), y = parts(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
    }
    return 0;
  }
  // ---- Sync across devices (opt-in) ----
  // storage.sync allows 8 KB per item and 100 KB in all, so preferences go in
  // one item and site rules are split into "sites0", "sites1"… shards.
  // Device-only keys (the sync switch itself, update status, snippets) never sync.
  const SYNCED = ['copy', 'select', 'menu', 'paste', 'plain', 'autofill', 'typing', 'theme', 'snippets', 'updates'];
  const SHARD_BYTES = 7000; // headroom under the 8,192-byte item limit (key + JSON)
  const bytes = value => encodeURIComponent(JSON.stringify(value)).replace(/%[\dA-F]{2}/g, '_').length;
  function toSync(raw) {
    const settings = normalize(raw);
    const items = { prefs: {} };
    for (const key of SYNCED) items.prefs[key] = settings[key];
    let shard = {}, size = 10, count = 0;
    for (const host of Object.keys(settings.sites).sort()) {
      const entry = bytes(host) + bytes(settings.sites[host]) + 2;
      if (size + entry > SHARD_BYTES && Object.keys(shard).length) { items[`sites${count++}`] = shard; shard = {}; size = 10; }
      shard[host] = settings.sites[host];
      size += entry;
    }
    if (Object.keys(shard).length) items[`sites${count++}`] = shard;
    items.shards = count;
    // Lets a reader notice a shard from another version of the list. Kept inside
    // prefs, which 3.0.0 ignores and drops when it writes, so its copies count
    // as unmarked instead of mismatched.
    items.prefs.sums = Array.from({ length: count }, (_, i) => shardSum(items[`sites${i}`]));
    return items;
  }
  // Independent of key order, which browsers' sync storage doesn't keep.
  function shardSum(shard) {
    const { sites } = normalize({ version: 2, sites: shard });
    let hash = 0x811c9dc5;
    for (const character of JSON.stringify(Object.keys(sites).sort().map(host => [host, sites[host]]))) {
      hash = Math.imul(hash ^ character.codePointAt(0), 0x01000193) >>> 0;
    }
    return hash.toString(36);
  }
  // True when every item is there but the shards don't belong together.
  function syncMixed(items) {
    const sums = items?.prefs?.sums;
    if (!Array.isArray(sums) || syncIncomplete(items)) return false;
    return sums.length !== items.shards || sums.some((sum, i) => sum !== shardSum(items[`sites${i}`]));
  }
  // Items can arrive from the account a few at a time. True while the rule list
  // is missing some of its shards, so nobody mistakes it for a shorter list.
  function syncIncomplete(items) {
    if (!items || !Object.keys(items).length) return false;
    if (!items.prefs || typeof items.prefs !== 'object') return true;
    if (!Number.isInteger(items.shards)) return true; // Always written, even as 0.
    const count = Math.min(items.shards, 500);
    for (let i = 0; i < count; i++) if (!items[`sites${i}`]) return true;
    return false;
  }
  // The synced part of the settings, or null when nothing has been synced yet.
  function fromSync(items) {
    if (!items || typeof items.prefs !== 'object' || !items.prefs) return null;
    const sites = {};
    const count = Math.min(Number(items.shards) || 0, 500);
    for (let i = 0; i < count; i++) Object.assign(sites, items[`sites${i}`]);
    const settings = normalize({ version: 2, ...items.prefs, sites });
    const synced = { sites: settings.sites };
    for (const key of SYNCED) synced[key] = settings[key];
    return synced;
  }
  // Combines two synced copies that both moved on from `base`: this device's own
  // edits win, and everything it didn't touch follows the account. Each switch
  // of a site rule and each typing setting counts on its own.
  function mergeSync(base, local, remote) {
    const pick = (key, b, l, r) => l[key] === b[key] ? r[key] : l[key];
    const merged = { version: 2, sites: {}, typing: {} };
    for (const key of SYNCED) if (key !== 'typing') merged[key] = pick(key, base, local, remote);
    for (const key of Object.keys(DEFAULTS.typing)) merged.typing[key] = pick(key, base.typing, local.typing, remote.typing);
    for (const host of new Set([...Object.keys(remote.sites), ...Object.keys(local.sites)])) {
      const [b, l, r] = [base, local, remote].map(side => asRule(side.sites[host]));
      const rule = {};
      for (const key of ['enabled', ...FEATURES]) {
        const value = pick(key, b, l, r);
        if (value !== undefined) rule[key] = value;
      }
      if (Object.keys(rule).length) merged.sites[host] = packRule(rule);
    }
    return fromSync(toSync(merged));
  }
  const syncBytes = items => Object.entries(items).reduce((sum, [key, value]) => sum + key.length + bytes(value), 0);
  const speedLabel = cps => cps === 0 ? 'Instant' : `${cps} chars/sec`;
  function estimate(chars, cps) {
    if (!chars) return '';
    if (cps === 0) return 'about a second';
    const seconds = Math.ceil(chars / cps);
    return seconds < 60 ? `about ${seconds}s` : `about ${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
  }
  function applyTheme(theme, root = document.documentElement) {
    if (theme === 'system') root.removeAttribute('data-theme'); else root.dataset.theme = theme;
  }
  // Firefox has no chrome.debugger, so typing runs through the content script there.
  const FIREFOX = typeof navigator !== 'undefined' && /\bFirefox\//.test(navigator.userAgent || '');
  function applyBrowser(root = document.documentElement) {
    if (FIREFOX) root.classList.add('firefox');
  }
  // Chrome has a shortcuts page; Firefox 137+ opens its own shortcut editor.
  // Older Firefox can do neither (it won't open chrome:// pages), so it gets
  // directions instead. Resolves to that text, or '' once the editor opened.
  const SHORTCUTS_HELP = 'To change shortcuts, open about:addons, click the gear icon and choose Manage Extension Shortcuts.';
  const CHROME_SHORTCUTS_HELP = 'To change shortcuts, open chrome://extensions/shortcuts.';
  async function openShortcuts() {
    try {
      if (chrome.commands?.openShortcutSettings) await chrome.commands.openShortcutSettings();
      else if (FIREFOX) return SHORTCUTS_HELP;
      else await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
      return '';
    } catch { return FIREFOX ? SHORTCUTS_HELP : CHROME_SHORTCUTS_HELP; }
  }
  globalThis.CopycatSettings = Object.freeze({ DEFAULTS, FEATURES, SPEEDS, SYNCED, FIREFOX, normalize, toSync, fromSync, syncIncomplete, syncMixed, mergeSync, syncBytes, lineage, effective, inherited, setRule, supportedUrl, compareVersions, speedLabel, estimate, applyTheme, applyBrowser, openShortcuts });
})();

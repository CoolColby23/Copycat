// Shared settings model for the content script, service worker, popup and
// options page. Plain script (no modules) so every context can load it.
(() => {
  'use strict';
  if (globalThis.CopycatSettings) return;
  const FEATURES = ['copy', 'select', 'menu', 'paste', 'autofill'];
  const SPEEDS = [5, 8, 12, 20, 30, 45, 60, 100, 0]; // characters/second; 0 = instant
  const DEFAULTS = Object.freeze({
    version: 2,
    copy: true, select: true, menu: true, paste: true, autofill: false,
    sites: {},
    typing: { cps: 12, countdown: 5, exact: true },
    theme: 'system',
    snippets: true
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
      menu: bool(raw.menu, !legacyCopy),
      paste: bool(raw.paste, true),
      autofill: bool(raw.autofill, false),
      sites,
      typing: {
        cps: SPEEDS.includes(cps) ? cps : DEFAULTS.typing.cps,
        countdown: [0, 3, 5, 10].includes(countdown) ? countdown : DEFAULTS.typing.countdown,
        exact: bool(typing.exact, true)
      },
      theme: ['system', 'light', 'dark'].includes(raw.theme) ? raw.theme : 'system',
      snippets: bool(raw.snippets, true)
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
  function setRule(settings, host, key, value) {
    const sites = { ...settings.sites };
    const rule = { ...asRule(sites[host]) };
    if (value === undefined) delete rule[key]; else rule[key] = value;
    const keys = Object.keys(rule);
    if (!keys.length) delete sites[host];
    else sites[host] = keys.length === 1 && keys[0] === 'enabled' ? rule.enabled : rule;
    return sites;
  }
  function supportedUrl(raw) {
    try {
      const url = new URL(raw);
      if (!['http:', 'https:'].includes(url.protocol)) return null;
      if (url.hostname === 'chromewebstore.google.com' || (url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'))) return null;
      return url;
    } catch { return null; }
  }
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
  globalThis.CopycatSettings = Object.freeze({ DEFAULTS, FEATURES, SPEEDS, normalize, lineage, effective, setRule, supportedUrl, speedLabel, estimate, applyTheme });
})();

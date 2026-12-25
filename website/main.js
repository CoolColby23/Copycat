// Download links go straight to GitHub releases. Without JavaScript (or if
// GitHub's API is unreachable) the button opens the latest release page.
// With it, this script asks GitHub's public API for the newest release and
// points the button at the right file for the visitor's browser, with its
// version, size and "What's new" list.
// Each release carries Copycat-v<version>.zip (Chrome) and
// Copycat-v<version>-firefox.zip / .xpi (Firefox), plus copies with fixed
// names (Copycat-chrome.zip, Copycat-firefox.zip, Copycat-firefox.xpi) that
// /releases/latest/download/<name> always serves.
(function () {
  const repo = document.querySelector('meta[name="copycat-repo"]').content.trim();
  const repoUrl = `https://github.com/${repo}`;
  const CACHE_KEY = `copycat-release:${repo}`;
  const CACHE_MS = 10 * 60 * 1000;
  const FIREFOX = /\bFirefox\//.test(navigator.userAgent);

  const btn = document.getElementById('download-btn');
  const label = document.getElementById('download-label');
  const meta = document.getElementById('release-meta');
  const other = document.getElementById('download-other');
  const news = document.getElementById('whats-new');

  // Copy buttons for addresses browsers won't open from a web page.
  document.querySelectorAll('[data-copy]').forEach((button) => {
    button.addEventListener('click', () => {
      const done = (text) => {
        button.textContent = text;
        setTimeout(() => { button.textContent = 'Copy'; }, 1600);
      };
      if (!navigator.clipboard) { done('Copy failed'); return; }
      navigator.clipboard.writeText(button.dataset.copy).then(() => done('Copied'), () => done('Copy failed'));
    });
  });

  // Put the visitor's browser first in the install steps.
  if (FIREFOX) document.documentElement.classList.add('is-firefox');

  // Copycat needs a desktop Chrome-family browser or Firefox.
  (function browserNote() {
    const note = document.getElementById('browser-note');
    const ua = navigator.userAgent;
    const mobile = navigator.userAgentData ? navigator.userAgentData.mobile : /Mobi|Android|iPhone|iPad/i.test(ua);
    const chromium = navigator.userAgentData
      ? navigator.userAgentData.brands.some((b) => /Chromium|Google Chrome/.test(b.brand))
      : /Chrome\//.test(ua) && !/CriOS/.test(ua);
    let text = '';
    if (mobile) text = 'Copycat is a desktop extension. Open this page on your computer to install it.';
    else if (!chromium && !FIREFOX) text = "Copycat runs in Chrome, Edge, Brave and Firefox. Safari isn't supported.";
    if (text) {
      note.textContent = text;
      note.hidden = false;
    }
  })();

  const kb = (bytes) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

  // Keeps the plain link to the latest release page.
  function fallback(message) {
    btn.href = `${repoUrl}/releases/latest`;
    label.textContent = 'Download the latest version';
    if (message) meta.textContent = message;
  }

  function show(release) {
    const mine = FIREFOX ? release.firefox : release.chrome;
    const theirs = FIREFOX ? release.chrome : release.firefox;
    if (!mine) {
      fallback(`${release.version} has no ${FIREFOX ? 'Firefox' : 'Chrome'} download yet.`);
      return;
    }
    btn.href = mine.url;
    label.textContent = `Download ${release.version} for ${FIREFOX ? 'Firefox' : 'Chrome'}`;

    const date = new Date(release.published_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
    meta.textContent = `${mine.name} · ${kb(mine.size)} · Released ${date}`;
    if (release.notes_url) {
      meta.append(' · ');
      const notes = document.createElement('a');
      notes.href = release.notes_url;
      notes.textContent = 'Release notes';
      meta.append(notes);
    }
    if (FIREFOX && !release.firefox_signed) {
      meta.append(document.createElement('br'), 'Unsigned build: it stays installed until Firefox restarts.');
    }

    if (theirs) {
      other.hidden = false;
      const link = other.querySelector('a');
      link.href = theirs.url;
      link.textContent = FIREFOX ? 'Download for Chrome, Edge or Brave' : 'Download for Firefox';
    }

    if (release.changes && release.changes.length) {
      news.querySelector('summary').textContent = `What's new in ${release.version}`;
      const list = news.querySelector('ul');
      list.replaceChildren(...release.changes.map((text) => {
        const item = document.createElement('li');
        item.textContent = text;
        return item;
      }));
      news.hidden = false;
    }
  }

  // The parts of GitHub's release answer this page uses.
  function fromGitHub(release) {
    const asset = (test) => {
      const found = (release.assets || []).filter((a) => test(a.name))
        .sort((a, b) => Number(/\.xpi$/i.test(b.name)) - Number(/\.xpi$/i.test(a.name)))[0];
      return found ? { name: found.name, size: found.size, url: found.browser_download_url } : null;
    };
    const section = /## What's new[^\n]*\n([\s\S]*?)(?=\n## |$)/.exec(release.body || '');
    return {
      version: release.tag_name,
      published_at: release.published_at,
      chrome: asset((name) => /^Copycat-v[\d.]+\.zip$/i.test(name)),
      firefox: asset((name) => /^Copycat-v[\d.]+-firefox\.(xpi|zip)$/i.test(name)),
      firefox_signed: (release.assets || []).some((a) => /\.xpi$/i.test(a.name)),
      changes: section ? section[1].split('\n').filter((l) => /^\s*[-*] /.test(l)).map((l) => l.replace(/^\s*[-*] /, '').replace(/\*\*|`/g, '').trim()).slice(0, 12) : [],
      notes_url: release.html_url,
    };
  }

  function readCache() {
    try {
      const hit = JSON.parse(sessionStorage.getItem(CACHE_KEY));
      if (hit && Date.now() - hit.at < CACHE_MS) return hit.release;
    } catch (_) { /* storage blocked or empty */ }
    return null;
  }
  function writeCache(release) {
    try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), release })); } catch (_) { /* storage blocked */ }
  }

  const getJson = (url, options) => fetch(url, options).then((res) => {
    if (res.status === 404) throw new Error('none');
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  });

  const cached = readCache();
  if (cached) { show(cached); return; }

  getJson(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
    .then(fromGitHub)
    .then((release) => { writeCache(release); show(release); })
    // The plain link to the release page still works.
    .catch((err) => fallback(err.message === 'none' ? 'No release published yet. Check back soon.' : ''));
})();

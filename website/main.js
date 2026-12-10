// Fills the download button with the newest GitHub release's zip.
// The release workflow (.github/workflows/release.yml) attaches Copycat-v<version>.zip to each release.
(function () {
  const repo = document.querySelector('meta[name="copycat-repo"]').content.trim();
  const repoUrl = `https://github.com/${repo}`;
  const latestUrl = `${repoUrl}/releases/latest`;
  const CACHE_KEY = `copycat-latest:${repo}`;
  const CACHE_MS = 10 * 60 * 1000;

  const btn = document.getElementById('download-btn');
  const label = document.getElementById('download-label');
  const meta = document.getElementById('release-meta');

  document.querySelectorAll('[data-repo-link]').forEach((a) => {
    a.href = repoUrl + (a.dataset.path || '');
  });

  function fallback(message) {
    btn.href = latestUrl;
    btn.removeAttribute('aria-disabled');
    label.textContent = 'Download from GitHub';
    meta.textContent = message;
  }

  function show(release) {
    const asset = (release.assets || []).find((a) => /\.zip$/i.test(a.name));
    if (!asset) {
      fallback(`${release.tag_name} has no zip attached yet.`);
      return;
    }
    btn.href = asset.browser_download_url;
    btn.removeAttribute('aria-disabled');
    label.textContent = `Download ${release.tag_name}`;

    const date = new Date(release.published_at).toLocaleDateString(undefined, {
      year: 'numeric', month: 'long', day: 'numeric',
    });
    const size = `${Math.max(1, Math.round(asset.size / 1024))} KB`;
    meta.textContent = '';
    meta.append(`${asset.name} · ${size} · Released ${date} · `);
    const notes = document.createElement('a');
    notes.href = release.html_url;
    notes.textContent = "What's new";
    meta.append(notes);
  }

  function readCache() {
    try {
      const hit = JSON.parse(sessionStorage.getItem(CACHE_KEY));
      if (hit && Date.now() - hit.at < CACHE_MS) return hit.release;
    } catch (_) { /* storage blocked or empty */ }
    return null;
  }

  function writeCache(release) {
    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), release }));
    } catch (_) { /* storage blocked */ }
  }

  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.startsWith('OWNER/')) {
    fallback('Set the copycat-repo meta tag in index.html to your GitHub repository.');
    return;
  }

  const cached = readCache();
  if (cached) {
    show(cached);
    return;
  }

  fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
  })
    .then((res) => {
      if (res.status === 404) throw new Error('none');
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    })
    .then((release) => {
      writeCache(release);
      show(release);
    })
    .catch((err) => {
      fallback(err.message === 'none'
        ? 'No release published yet. Check back soon.'
        : "Couldn't reach GitHub. The button opens the latest release there.");
    });
})();

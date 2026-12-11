// GET /api/latest → the newest release's version, date, files and notes.
const { latestRelease, repoIsPublic, pick, changes } = require('./_release.js');

module.exports = async (req, res) => {
  // The extension's opt-in update check may read this from any browser.
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const [release, open] = await Promise.all([latestRelease(), repoIsPublic().catch(() => false)]);
    if (!release) {
      res.setHeader('Cache-Control', 'public, s-maxage=60');
      return res.status(404).json({ error: 'No release published yet.' });
    }
    const file = (kind) => {
      const asset = pick(release, kind);
      return asset ? { name: asset.name, size: asset.size, url: `/api/download?browser=${kind}` } : null;
    };
    // Cached at Vercel's edge for 5 minutes, so GitHub sees a handful of requests an hour.
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
    return res.status(200).json({
      version: release.tag_name,
      published_at: release.published_at,
      chrome: file('chrome'),
      firefox: file('firefox'),
      firefox_signed: Boolean(pick(release, 'firefox-xpi')),
      changes: changes(release.body),
      // Only link to GitHub once visitors can open it.
      notes_url: open ? release.html_url : null,
      repo_public: open,
    });
  } catch (error) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: error.message });
  }
};

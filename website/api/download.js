// GET /api/download?browser=chrome|firefox|firefox-xpi|firefox-zip
// Redirects to the newest release's file for that browser.
const { latestRelease, pick, signedUrl } = require('./_release.js');

module.exports = async (req, res) => {
  const kind = String(req.query.browser || 'chrome');
  try {
    const release = await latestRelease();
    const asset = release && pick(release, kind);
    if (!asset) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).send('That download is not available yet.');
    }
    // Signed URLs expire after a few minutes, so never cache the redirect.
    res.setHeader('Cache-Control', 'no-store');
    return res.redirect(302, await signedUrl(asset));
  } catch (error) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).send(`Couldn't reach GitHub (${error.message}). Try again in a minute.`);
  }
};

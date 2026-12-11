// Shared by /api/latest and /api/download (Vercel serverless functions).
// Reads the newest GitHub release server-side, so the download works while
// the repository is private. Set in Vercel → Project → Settings → Environment
// Variables:
//   GITHUB_TOKEN  a fine-grained token with read-only "Contents" access to
//                 this repository only (optional once the repo is public)
//   GITHUB_REPO   owner/name (defaults to CoolColby23/Copycat)
// The token never reaches the browser: downloads are redirects to GitHub's
// short-lived signed URLs for the release file.
const REPO = process.env.GITHUB_REPO || 'CoolColby23/Copycat';
const API = `https://api.github.com/repos/${REPO}`;

function headers(accept = 'application/vnd.github+json') {
  const result = { Accept: accept, 'User-Agent': 'copycat-website', 'X-GitHub-Api-Version': '2022-11-28' };
  if (process.env.GITHUB_TOKEN) result.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return result;
}

async function latestRelease() {
  const response = await fetch(`${API}/releases/latest`, { headers: headers() });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return response.json();
}

// Whether visitors can open the repository (hide GitHub links until then).
async function repoIsPublic() {
  const response = await fetch(API, { headers: headers() });
  if (!response.ok) return false;
  return !(await response.json()).private;
}

// Which release file each browser gets. The Chrome zip has no suffix.
const KINDS = {
  chrome: (name) => /^Copycat-v[\d.]+\.zip$/i.test(name),
  firefox: (name) => /-firefox\.xpi$/i.test(name) || /-firefox\.zip$/i.test(name),
  'firefox-xpi': (name) => /-firefox\.xpi$/i.test(name),
  'firefox-zip': (name) => /-firefox\.zip$/i.test(name),
};

function pick(release, kind) {
  const match = KINDS[kind];
  if (!match) return null;
  // Prefer a signed .xpi for "firefox" when the release has one.
  const assets = [...(release.assets || [])].sort((a, b) => Number(/\.xpi$/i.test(b.name)) - Number(/\.xpi$/i.test(a.name)));
  return assets.find((asset) => match(asset.name)) || null;
}

// The "What's new" bullets from the release notes.
function changes(body) {
  const section = /## What's new[^\n]*\n([\s\S]*?)(?=\n## |$)/.exec(body || '');
  if (!section) return [];
  return section[1]
    .split('\n')
    .filter((line) => /^\s*[-*] /.test(line))
    .map((line) => line.replace(/^\s*[-*] /, '').replace(/\*\*|`/g, '').trim())
    .slice(0, 12);
}

// GitHub answers an asset download with a redirect to a signed URL valid for
// a few minutes; pass that redirect on instead of streaming the file.
async function signedUrl(asset) {
  const response = await fetch(`${API}/releases/assets/${asset.id}`, {
    headers: headers('application/octet-stream'),
    redirect: 'manual',
  });
  const location = response.headers.get('location');
  if (response.status >= 300 && response.status < 400 && location) return location;
  if (response.ok) return asset.browser_download_url; // Public repo: the plain URL works.
  throw new Error(`GitHub answered ${response.status}`);
}

module.exports = { latestRelease, repoIsPublic, pick, changes, signedUrl };

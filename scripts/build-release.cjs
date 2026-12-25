#!/usr/bin/env node
// Builds, from the shared extension/ folder:
//   dist/Copycat-v<version>.zip          Chrome: a "Copycat" folder + INSTALL.txt
//   dist/Copycat-v<version>-firefox.zip  Firefox: files at the root, Firefox manifest
//   dist/firefox/                        the unpacked Firefox build (for web-ext)
//   dist/release-notes.md                install steps + this version's CHANGELOG section
// Version comes from extension/manifest.json.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { firefoxManifest, MIN_FIREFOX } = require('./firefox-manifest.cjs');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
const version = manifest.version;
// The zip always unpacks to "Copycat". Since 3.0.0 the manifest "key" fixes the
// extension ID, so settings survive updates wherever the folder lives. Before
// that, Chrome derived the ID from the folder path.
const folderName = 'Copycat';
const zipName = `Copycat-v${version}.zip`;
const firefoxZipName = `Copycat-v${version}-firefox.zip`;
const checkOnly = process.argv.includes('--check');

if (!/^\d+(\.\d+){0,3}$/.test(version)) fail(`manifest version "${version}" must be 1-4 dot-separated numbers (Chrome's format).`);
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (pkg.version !== version) console.warn(`build-release: note: package.json is ${pkg.version}; manifest.json (${version}) is what gets released.`);

function fail(msg) {
  console.error(`build-release: ${msg}`);
  process.exit(1);
}

// Pull "## [x.y.z]" section out of CHANGELOG.md.
const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
const escaped = version.replace(/\./g, '\\.');
// Heading must be exactly this version: "## [2.1.0]", "## 2.1.0" or "## [2.1.0] - date", not 2.1.01 or 2.1.0-x.
const match = changelog.match(new RegExp(`^## (?:\\[v?${escaped}\\]|v?${escaped}(?=[ \\t]|$))[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm'));
if (!match || !match[1].trim()) {
  fail(`CHANGELOG.md has no "## [${version}]" section. Add one before bumping the version.`);
}
const changes = match[1].trim();
if (/\bTODO\b/.test(changes)) fail(`CHANGELOG.md's [${version}] section still contains TODO. Write the notes before releasing.`);
const minChrome = manifest.minimum_chrome_version;
if (checkOnly) {
  console.log(`build-release: v${version} is ready (CHANGELOG section found).`);
  process.exit(0);
}

const install = `## Install in Chrome${minChrome ? ` (version ${minChrome} or newer)` : ''}

1. Download **${zipName}** below and unzip it. You get a folder named **${folderName}**.
2. Move that folder somewhere permanent, such as Documents. Chrome loads the extension from there, so don't delete it.
3. Open \`chrome://extensions\` and turn on **Developer mode** (top-right corner).
4. Click **Load unpacked** and select the **${folderName}** folder (the one containing \`manifest.json\`).
5. Pin Copycat from Chrome's puzzle-piece Extensions menu, then reload any tabs that were already open.

## Update from an earlier version

**Coming from a version before 3.0.0?** Copycat now has a fixed extension ID, so Chrome sees this version as a new extension and your old settings and site rules don't carry over. **Before you remove the old Copycat**, open its settings page and click **Export**: removing it deletes its settings. Afterwards, click **Import** in the new one and pick that file. You only need to do this once.

1. Unzip the new version and replace the contents of your existing **${folderName}** folder with the new files.
2. Open \`chrome://extensions\` and click the reload icon on Copycat's card. Accept any new permissions Chrome asks for. (Coming from before 3.0.0, remove the old Copycat card and click **Load unpacked** instead.)
3. Reload your open tabs.

From 3.0.0 on, updates keep your settings and site rules, even if you load the new version from a different folder.

## Firefox (version ${MIN_FIREFOX.replace(/\.0$/, '')} or newer)

If this release has a **.xpi** file, it is signed by Mozilla: open it in Firefox and click **Add**. Updating works the same way.

Otherwise, **${firefoxZipName}** is unsigned and loads only until Firefox restarts:

1. Download **${firefoxZipName}**.
2. Open \`about:debugging#/runtime/this-firefox\` and click **Load Temporary Add-on…**.
3. Pick the zip file.

In Firefox, *Type into page* inserts text into the field instead of using a debugger, so no banner appears.`;

fs.rmSync(dist, { recursive: true, force: true });
const skip = (src) => !/(^|[\\/])(\.DS_Store|Icon\r)$/.test(src);

// Firefox: same files, Firefox manifest, zipped with manifest.json at the root
// (what about:debugging and addons.mozilla.org expect).
const firefoxDir = path.join(dist, 'firefox');
fs.cpSync(path.join(root, 'extension'), firefoxDir, { recursive: true, filter: skip });
// Chrome-only helper page (Firefox's background page does this work).
for (const file of ['offscreen.html', 'offscreen.js']) fs.rmSync(path.join(firefoxDir, file), { force: true });
fs.writeFileSync(path.join(firefoxDir, 'manifest.json'), `${JSON.stringify(firefoxManifest(manifest), null, 2)}\n`);
const firefoxZipPath = path.join(dist, firefoxZipName);
execFileSync('zip', ['-r', '-X', '-q', firefoxZipPath, '.'], { cwd: firefoxDir, stdio: 'inherit' });

const stage = path.join(dist, 'stage');
const target = path.join(stage, folderName);
fs.mkdirSync(stage, { recursive: true });
fs.cpSync(path.join(root, 'extension'), target, { recursive: true, filter: skip });

const plain = (md) => md.replace(/\*\*/g, '').replace(/`/g, '');
fs.writeFileSync(
  path.join(target, 'INSTALL.txt'),
  `Copycat v${version}\n\n${plain(install).replace(/^## /gm, '')}\n\nWhat's new in v${version}\n\n${plain(changes)}\n`
);

const zipPath = path.join(dist, zipName);
execFileSync('zip', ['-r', '-X', '-q', zipPath, folderName], { cwd: stage, stdio: 'inherit' });
fs.rmSync(stage, { recursive: true, force: true });

fs.writeFileSync(
  path.join(dist, 'release-notes.md'),
  `## What's new in v${version}\n\n${changes}\n\n${install}\n`
);

console.log(`version=${version}`);
console.log(`zip=${path.relative(root, zipPath)}`);
console.log(`firefox_zip=${path.relative(root, firefoxZipPath)}`);
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nzip=${zipPath}\nfirefox_zip=${firefoxZipPath}\nfirefox_dir=${firefoxDir}\n`);
}

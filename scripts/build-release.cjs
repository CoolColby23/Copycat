#!/usr/bin/env node
// Builds dist/Copycat-v<version>.zip (the extension folder + install instructions)
// and dist/release-notes.md (install steps + this version's CHANGELOG section).
// Version comes from extension/manifest.json.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
const version = manifest.version;
// The zip always unpacks to "Copycat": Chrome identifies an unpacked extension
// by its folder path, so updating in place keeps the same extension and settings.
const folderName = 'Copycat';
const zipName = `Copycat-v${version}.zip`;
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

1. Unzip the new version and replace the contents of your existing **${folderName}** folder with the new files. Keep the same folder location.
2. Open \`chrome://extensions\` and click the reload icon on Copycat's card. Accept any new permissions Chrome asks for.
3. Reload your open tabs.

Replacing the files in place keeps your settings and site rules. If you load the new version from a different folder instead, Chrome treats it as a new extension and your settings start fresh. To be safe, use **Export** in Copycat's settings page before updating.`;

fs.rmSync(dist, { recursive: true, force: true });
const stage = path.join(dist, 'stage');
const target = path.join(stage, folderName);
fs.mkdirSync(stage, { recursive: true });
fs.cpSync(path.join(root, 'extension'), target, {
  recursive: true,
  filter: (src) => !/(^|[\\/])(\.DS_Store|Icon\r)$/.test(src),
});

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
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nzip=${zipPath}\n`);
}

#!/usr/bin/env node
// Usage: npm run release:bump -- 2.1.0
// Sets the version in extension/manifest.json and package.json, and adds a
// "## [2.1.0]" section to the top of CHANGELOG.md for you to fill in.
// Pushing the manifest change to main publishes the GitHub release.
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const version = process.argv[2];
if (!/^\d+(\.\d+){0,3}$/.test(version || '')) {
  console.error('Usage: npm run release:bump -- <version>   (for example 2.1.0)');
  process.exit(1);
}
for (const file of ['extension/manifest.json', 'package.json']) {
  const full = path.join(root, file);
  const text = fs.readFileSync(full, 'utf8');
  // Edit in place so the rest of the file's formatting is untouched.
  const next = text.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`);
  if (next === text && !text.includes(`"version": "${version}"`)) { console.error(`No "version" field in ${file}`); process.exit(1); }
  fs.writeFileSync(full, next);
}
const changelogPath = path.join(root, 'CHANGELOG.md');
const changelog = fs.readFileSync(changelogPath, 'utf8');
if (!new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`, 'm').test(changelog)) {
  const first = changelog.search(/^## /m);
  const section = `## [${version}]\n\n- TODO: describe what changed.\n\n`;
  fs.writeFileSync(changelogPath, first === -1 ? `${changelog.trimEnd()}\n\n${section}` : changelog.slice(0, first) + section + changelog.slice(first));
}
console.log(`Version set to ${version}. Next: replace the TODO in CHANGELOG.md, commit, and push to main to publish the release.`);

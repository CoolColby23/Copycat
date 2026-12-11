// Turns extension/manifest.json (Chrome) into the Firefox manifest.
// The extension code is shared; only the manifest differs:
// - Firefox runs the background as an event page (background.scripts), not a
//   service worker, so settings.js is listed instead of imported.
// - Firefox has no chrome.debugger; typing runs through the content script.
// - Firefox has no offscreen documents; OCR and clipboard writes run in the
//   background page instead.
// - Firefox MV3 treats site access as host permissions, listed explicitly.
// - AMO needs an add-on ID and a data-collection declaration.
// Changing GECKO_ID after the first signed release makes Firefox treat
// Copycat as a different add-on, so pick it once and keep it.
const GECKO_ID = 'copycat@coolcolby23.github.io';
// world: "MAIN" content scripts need Firefox 128.
const MIN_FIREFOX = '128.0';

function firefoxManifest(chrome) {
  const manifest = JSON.parse(JSON.stringify(chrome));
  delete manifest.minimum_chrome_version;
  // The key pins the Chrome extension ID; Firefox uses the gecko id instead.
  delete manifest.key;
  // No debugger; no offscreen API (the background page has a DOM itself).
  manifest.permissions = manifest.permissions.filter((name) => !['debugger', 'offscreen'].includes(name));
  // The background page also runs the OCR engine, which Chrome puts in an
  // offscreen document.
  manifest.background = { scripts: ['settings.js', 'vendor/tesseract/tesseract.min.js', 'ocr.js', 'background.js'] };
  const sites = [...new Set(manifest.content_scripts.flatMap((script) => script.matches))];
  manifest.host_permissions = sites;
  manifest.browser_specific_settings = {
    gecko: {
      id: GECKO_ID,
      strict_min_version: MIN_FIREFOX,
      data_collection_permissions: { required: ['none'] },
    },
  };
  return manifest;
}

module.exports = { firefoxManifest, GECKO_ID, MIN_FIREFOX };

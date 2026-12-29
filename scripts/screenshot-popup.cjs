// Renders the real popup (extension/popup.html) with a stubbed chrome API and
// saves light and dark screenshots for the website:
//   website/assets/popup-light.png, website/assets/popup-dark.png
// Run with `npm run website:screenshots` after changing the popup.
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const scheme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width: 360, height: 1400 }, deviceScaleFactor: 2, colorScheme: scheme });
      await page.addInitScript(version => {
        const store = { version: 2, sites: {}, typing: { cps: 30, countdown: 3, exact: true } };
        window.chrome = {
          runtime: {
            getManifest: () => ({ version }),
            sendMessage: async () => ({ state: 'idle' }),
            connect: () => ({ onMessage: { addListener() {} } })
          },
          tabs: {
            query: async () => [{ id: 1, url: 'https://recipes.example.com/pancakes' }],
            sendMessage: async () => ({
              ready: true,
              stats: { copy: 3, select: 12, menu: 2, paste: 1, editor: 0, autofill: 0 },
              editors: [],
              blockers: { listeners: { copy: 1, menu: 1, paste: 1 }, inline: 2, css: 4, autocomplete: 0 }
            })
          },
          commands: { getAll: async () => [{ name: 'pick-text', shortcut: '⌥⇧C' }] },
          storage: {
            local: { get: async () => store, set: async () => {} },
            session: { get: async d => d, set: async () => {} },
            onChanged: { addListener() {} }
          }
        };
      }, version);
      await page.route('http://popup.local/**', route => {
        const file = path.join(root, 'extension', new URL(route.request().url()).pathname);
        if (!fs.existsSync(file)) return route.fulfill({ status: 404 });
        route.fulfill({ contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
      });
      await page.goto('http://popup.local/popup.html');
      await page.locator('#details:not([hidden])').waitFor();
      await page.locator('#type-text').fill('Whisk the eggs and milk, then fold in the flour.');
      await page.locator('#type-text').dispatchEvent('input');
      await page.locator('#type-text').blur();
      // Show the whole popup in one image instead of Chrome's 600px scroll area.
      await page.addStyleTag({ content: 'body{max-height:none;overflow:visible}' });
      const height = await page.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height));
      const out = path.join(root, 'website', 'assets', `popup-${scheme}.png`);
      await page.screenshot({ path: out, clip: { x: 0, y: 0, width: 360, height } });
      console.log(`Saved ${path.relative(root, out)}`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
})();

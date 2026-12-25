// OCR engine: the bundled Tesseract.js reads a set of hard images drawn on a
// canvas (tests/ocr-cases.cjs), loading only files from extension/ (any other
// request fails the test).
const { chromium, firefox } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cases = require('./ocr-cases.cjs');
async function run(name, launch) {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const outside = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.host !== 'ext.test') { outside.push(url.href); return route.abort(); }
      const file = path.join('extension', url.pathname === '/' ? 'offscreen.html' : url.pathname);
      if (!fs.existsSync(file)) return route.fulfill({ status: 404 });
      const type = { '.js': 'text/javascript', '.html': 'text/html', '.gz': 'application/gzip' }[path.extname(file)] || 'application/octet-stream';
      route.fulfill({ contentType: type, body: fs.readFileSync(file) });
    });
    await page.addInitScript(() => { window.chrome = { runtime: { getURL: p => `http://ext.test/${p}`, id: 'x', onMessage: { addListener() {} } } }; });
    await page.goto('http://ext.test/');
    const started = Date.now();
    const failures = [];
    for (const c of cases) {
      const result = await page.evaluate(async ({ c, draw }) => CopycatOCR.recognize((0, eval)(`(${draw})`)(c)), { c, draw: cases.draw.toString() });
      const share = cases.score(c, result.text);
      if (share < (c.min ?? 1)) failures.push(`${c.name}: ${Math.round(share * 100)}% of words, read ${JSON.stringify(result.text)}`);
      // The whole left column, then the whole right one.
      const flat = text => text.replace(/\W+/g, ' ').trim().toLowerCase();
      if (c.columns && flat(result.text) !== flat(c.columns.flat().join(' '))) failures.push(`${c.name}: columns were interleaved: ${JSON.stringify(result.text)}`);
    }
    assert.deepEqual(failures, [], `${name} misread some images`);
    assert.deepEqual(outside, [], 'no requests outside the extension');
    console.log(`OCR passed in ${name}: ${cases.length} images (colours, fonts, small text, noise, columns, transparency) read in ${Date.now() - started} ms with bundled files only.`);
  } finally { await browser.close(); }
}
(async () => {
  await run('Chrome', () => chromium.launch({ channel: 'chrome', headless: true }));
  await run('Firefox', () => firefox.launch({ headless: true }));
})().catch(error => { console.error(error); process.exit(1); });

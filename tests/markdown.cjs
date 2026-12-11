// Copy as Markdown: the converter against real DOM in Chrome.
const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = `<article id="doc">
  <h1>Release <em>notes</em></h1>
  <p>Copycat is <strong>small</strong> and <a href="/about">local</a>. Use <code>npm test</code>, see https://x.test.
  Stars like * and _under_ stay literal.</p>
  <h3>Steps</h3>
  <ol start="3"><li>Install</li><li>Pin it<ul><li>Puzzle menu</li><li>Click <b>pin</b></li></ul></li></ol>
  <ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> todo</li></ul>
  <blockquote><p>Quoted line one.</p><p>Line two</p></blockquote>
  <pre><code class="language-js">if (a) {
  return \`b\`;
}</code></pre>
  <p>Line<br>break and <img src="/cat.png" alt="a cat"> and <a href="https://x.test/">https://x.test/</a></p>
  <table><thead><tr><th>Key</th><th>Does</th></tr></thead><tbody><tr><td>Alt+Shift+K</td><td>toggle | site</td></tr><tr><td>Esc</td><td>stop</td></tr></tbody></table>
  <hr><p># not a heading</p><script>bad()</script><p hidden>secret</p>
</article><pre id="code" class="language-py">def f():\n    return 1</pre>`;
const expected = `# Release *notes*

Copycat is **small** and [local](http://md.test/about). Use \`npm test\`, see https://x.test. Stars like \\* and \\_under\\_ stay literal.

### Steps

3. Install
4. Pin it
   - Puzzle menu
   - Click **pin**

- [x] done
- [ ] todo

> Quoted line one.
>
> Line two

\`\`\`js
if (a) {
  return \`b\`;
}
\`\`\`

Line  
break and ![a cat](http://md.test/cat.png) and <https://x.test/>

| Key | Does |
| --- | --- |
| Alt+Shift+K | toggle \\| site |
| Esc | stop |

---

\\# not a heading`;
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.route('http://md.test/', r => r.fulfill({ contentType: 'text/html', body: `<!doctype html><body>${html}</body>` }));
    await page.goto('http://md.test/');
    await page.addScriptTag({ content: fs.readFileSync('extension/markdown.js', 'utf8') });
    const whole = await page.evaluate(() => CopycatMarkdown.fromNode(document.getElementById('doc')));
    assert.equal(whole, expected);
    // A selection inside a code block keeps the fence.
    const inPre = await page.evaluate(() => {
      const pre = document.getElementById('code');
      const range = document.createRange(); range.setStart(pre.firstChild, 0); range.setEnd(pre.firstChild, 12);
      getSelection().removeAllRanges(); getSelection().addRange(range);
      return CopycatMarkdown.fromSelection();
    });
    assert.equal(inPre, '```py\ndef f():\n   \n```');
    // A selection across two paragraphs.
    const across = await page.evaluate(() => {
      const ps = document.querySelectorAll('#doc p');
      const range = document.createRange(); range.setStart(ps[0].firstChild, 10); range.setEnd(ps[2].lastChild, 0);
      getSelection().removeAllRanges(); getSelection().addRange(range);
      return CopycatMarkdown.fromSelection();
    });
    assert.match(across, /^\*\*small\*\* and \[local\]/);
    console.log('Markdown passed: headings, emphasis, links, images, nested and task lists, quotes, fenced code with language, tables, rules, escaping, and selections.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });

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
    // Invisible text stays out, unless something inside it is made visible again.
    const unseen = await page.evaluate(() => {
      const box = document.createElement('div');
      box.innerHTML = '<ul><li>Seen</li><li style="visibility:hidden">Unseen</li><li style="visibility:hidden">No <b style="visibility:visible">but yes</b></li></ul><table><tr><th>Key</th><th>Value</th></tr><tr style="display:none"><td><pre>x</pre></td></tr></table>';
      document.body.append(box);
      const text = CopycatMarkdown.fromNode(box); box.remove(); return text;
    });
    assert.equal(unseen, '- Seen\n- **but yes**\n\n| Key | Value |\n| --- | --- |');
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
    // Part of a list, part of a table, code inside a list, linked cards.
    const md = (body, select) => page.evaluate(([body, select]) => {
      document.body.innerHTML = body;
      if (!select) return CopycatMarkdown.fromNode(document.body);
      const [a, b] = select.map(q => document.querySelector(q));
      const range = document.createRange(); range.setStart(a.firstChild, 0); range.setEnd(b.firstChild, b.firstChild.length);
      getSelection().removeAllRanges(); getSelection().addRange(range);
      return CopycatMarkdown.fromSelection();
    }, [body, select]);
    assert.equal(await md('<ul><li>one</li><li id="a">two</li><li id="b">three</li></ul>', ['#a', '#b']), '- two\n- three');
    assert.equal(await md('<ol start="4"><li>one</li><li id="a">two</li><li id="b">three</li></ol>', ['#a', '#b']), '5. two\n6. three');
    assert.equal(await md('<table><tbody><tr><td>x</td></tr><tr><td id="a">1</td><td>2</td></tr><tr><td>3</td><td id="b">4</td></tr></tbody></table>', ['#a', '#b']), '| 1 | 2 |\n| --- | --- |\n| 3 | 4 |');
    assert.equal(await md('<table><tbody><tr><td id="a">1</td><td id="b">2</td></tr></tbody></table>', ['#a', '#b']), '| 1 | 2 |\n| --- | --- |');
    assert.equal(await md('<ol><li>Run<pre><code class="language-py">if x:\n    y  = 1\n\n    z</code></pre></li><li>Done</li></ol>'),
      '1. Run\n   ```py\n   if x:\n       y  = 1\n\n       z\n   ```\n2. Done');
    assert.equal(await md('<blockquote>See<pre>a\n\n  b</pre></blockquote>'), '> See\n>\n> ```\n> a\n> \n>   b\n> ```');
    assert.equal(await md('<a href="https://x.test/p"><h3>Big <b>news</b></h3><p>Today</p></a>'), '[Big **news** Today](https://x.test/p)');
    assert.equal(await md('<table><tr><td><pre>1\n2</pre></td><td><pre>a\n  b</pre></td></tr></table>'), '```\n1\n2\n```\n\n```\na\n  b\n```');
    assert.equal(await md('<a href="https://x.test/report(a).pdf">Report</a>'), '[Report](https://x.test/report\\(a\\).pdf)');
    assert.equal(await page.evaluate(() => { document.body.replaceChildren(document.createTextNode('a\u00000\u0000b')); return CopycatMarkdown.fromNode(document.body); }), 'a0b');
    assert.equal(await md('<p>Seen</p><p style="display:none">Unseen</p>'), 'Seen');
    // Hidden items, rows, cells and code, whole or in a selection.
    const quiet = 'style="display:none"';
    assert.equal(await md(`<ul><li>a</li><li ${quiet}>no</li><li aria-hidden="true">no</li><li>b</li></ul>`), '- a\n- b');
    assert.equal(await md(`<table><tr><td>1</td><td ${quiet}>no</td><td>2</td></tr><tr aria-hidden="true"><td>no</td></tr><tbody ${quiet}><tr><td>no</td></tr></tbody><tr><td>3</td><td>4</td></tr></table>`), '| 1 | 2 |\n| --- | --- |\n| 3 | 4 |');
    assert.equal(await md(`<pre>let a;<span ${quiet}>no</span>\n  b</pre>`), '```\nlet a;\n  b\n```');
    assert.equal(await md(`<p id="a">One</p><p ${quiet}>no</p><p>Two <span ${quiet}>no</span><b>bold</b></p><p id="b">Three</p>`, ['#a', '#b']), 'One\n\nTwo **bold**\n\nThree');
    assert.equal(await md(`<ol><li>x</li><li ${quiet}>no</li><li id="a">two</li><li id="b">three</li></ol>`, ['#a', '#b']), '2. two\n3. three');
    // Invisible ones leave their text out but keep their column or number.
    const faint = 'style="visibility:hidden"';
    const grid = `<table><tr><th id="a">Name</th><th>Value</th></tr><tr><td ${faint}>no</td><td id="b">42</td></tr></table>`;
    for (const select of [null, ['#a', '#b']]) assert.equal(await md(grid, select), '| Name | Value |\n| --- | --- |\n|  | 42 |'.replace('|  |', '| |'));
    const steps = `<ol start="4"><li>x</li><li ${faint}>no</li><li id="a">two</li><li id="b">three</li></ol>`;
    assert.equal(await md(steps, ['#a', '#b']), '6. two\n7. three');
    assert.equal(await md(steps), '4. x\n6. two\n7. three');
    assert.equal(await md(`<p id="a">One</p><p ${faint}>no <b style="visibility:visible">yes</b></p><p id="b">Two</p>`, ['#a', '#b']), 'One\n\n**yes**\n\nTwo');
    // Text that looks like markup stays text; ordinary < and & stay as they are.
    assert.equal(await md('<p>Use &lt;em&gt; and &amp;copy; but a &lt; b, R&amp;D</p>'), 'Use \\<em> and \\&copy; but a < b, R&D');
    assert.equal(await md('<p><code>&lt;em&gt; &amp;amp;</code></p>'), '`<em> &amp;`');
    // Script links lose their address however they are written.
    for (const href of ['javascript:x()', 'JavaScript:x()', ' java\nscript:x()', 'data:text/html,x']) assert.equal(await md(`<a href="${href}">Go</a>`), 'Go', href);
    assert.equal(await md('<a href="mailto:a@b.test">Mail</a>'), '[Mail](mailto:a@b.test)');
    console.log('Markdown passed: headings, emphasis, links, images, nested and task lists, quotes, fenced code with language, tables, rules, escaping, selections (including part of a list or table), code in lists and quotes, linked cards.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });

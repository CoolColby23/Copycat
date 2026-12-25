// Runs the real-browser suites a few at a time; each uses its own ports,
// profile and page fixtures. Prints each suite's output when it ends, and
// fails if any suite did. TEST_JOBS sets how many run at once (default 3).
const { spawn } = require('node:child_process');
const path = require('node:path');
const SUITES = ['browser', 'editor', 'features', 'typing', 'typing-editors', 'tools', 'markdown', 'ocr', 'extension', 'sites', 'firefox', 'firefox-extension'];
const chosen = process.argv.slice(2).length ? process.argv.slice(2) : SUITES;
const queue = [...chosen];
const failed = [];
const run = name => new Promise(resolve => {
  const child = spawn(process.execPath, [path.join(__dirname, `${name}.cjs`)], { cwd: path.join(__dirname, '..') });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  child.on('close', code => { if (code !== 0) failed.push(name); console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${name}\n${output.trimEnd()}\n`); resolve(); });
});
const lane = async () => { while (queue.length) await run(queue.shift()); };
Promise.all(Array.from({ length: Math.max(1, Number(process.env.TEST_JOBS) || 3) }, lane)).then(() => {
  console.log(failed.length ? `${failed.length} of ${chosen.length} suites failed: ${failed.join(', ')}` : `All ${chosen.length} browser suites passed.`);
  process.exitCode = failed.length ? 1 : 0;
});

// Drives an installed Firefox through Marionette, its built-in automation
// protocol, so tests can load the real add-on (Playwright's Firefox can't).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const CANDIDATES = [
  process.env.FIREFOX_BIN,
  '/Applications/Firefox.app/Contents/MacOS/firefox',
  '/usr/bin/firefox',
  'C:\\Program Files\\Mozilla Firefox\\firefox.exe'
];
const findFirefox = () => CANDIDATES.find(file => file && fs.existsSync(file)) || null;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function launch({ port = 28281, prefs = {} } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'copycat-firefox-'));
  const all = { 'marionette.port': port, 'browser.shell.checkDefaultBrowser': false, 'datareporting.policy.dataSubmissionEnabled': false, 'app.update.enabled': false, 'browser.startup.homepage': 'about:blank', ...prefs };
  fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(all).map(([key, value]) => `user_pref(${JSON.stringify(key)}, ${JSON.stringify(value)});`).join('\n'));
  // A throwaway profile: never the user's own.
  const child = spawn(findFirefox(), ['--headless', '--marionette', '--no-remote', '--profile', profile], { stdio: 'ignore', env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } });
  let socket;
  for (let i = 0; i < 150 && !socket; i++) {
    socket = await new Promise(resolve => {
      const attempt = net.connect(port, '127.0.0.1', () => resolve(attempt));
      attempt.on('error', () => resolve(null));
    });
    if (!socket) await pause(200);
  }
  if (!socket) { child.kill('SIGKILL'); throw Error('Firefox did not start'); }
  let buffer = Buffer.alloc(0), id = 0;
  const waiting = new Map();
  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const colon = buffer.indexOf(58);
      if (colon < 0) return;
      const size = Number(buffer.subarray(0, colon));
      if (buffer.length < colon + 1 + size) return;
      const message = JSON.parse(buffer.subarray(colon + 1, colon + 1 + size));
      buffer = buffer.subarray(colon + 1 + size);
      if (!Array.isArray(message)) continue; // The greeting.
      const [, number, error, result] = message;
      const { resolve, reject } = waiting.get(number);
      waiting.delete(number);
      if (error) reject(Error(`${error.error}: ${error.message}`)); else resolve(result);
    }
  });
  let gone = false;
  const lost = () => {
    gone = true;
    for (const { reject } of waiting.values()) reject(Error('Firefox closed the connection'));
    waiting.clear();
  };
  socket.on('close', lost);
  socket.on('error', lost);
  const send = (command, params = {}) => new Promise((resolve, reject) => {
    if (gone) { reject(Error('Firefox closed the connection')); return; }
    waiting.set(++id, { resolve, reject });
    const body = Buffer.from(JSON.stringify([0, id, command, params]));
    socket.write(Buffer.concat([Buffer.from(`${body.length}:`), body]));
  });
  const context = value => send('Marionette:SetContext', { value });
  // Runs an async function's body in the current context and returns its value.
  const run = async (fn, ...args) => {
    const script = `const done = arguments[arguments.length - 1]; const args = Array.from(arguments).slice(0, -1);
      (${fn})(...args).then(value => done({ value }), error => done({ error: String(error && error.message || error) }));`;
    const { value } = await send('WebDriver:ExecuteAsyncScript', { script, args, newSandbox: false, sandbox: null });
    if (value?.error) throw Error(value.error);
    return value?.value;
  };
  await send('WebDriver:NewSession', { capabilities: {} });
  await send('WebDriver:SetTimeouts', { script: 60000 });
  return {
    send, run,
    // Same, with browser privileges.
    chrome: async (fn, ...args) => { await context('chrome'); try { return await run(fn, ...args); } finally { await context('content'); } },
    install: async dir => (await send('Addon:Install', { path: dir, temporary: true })).value,
    go: url => send('WebDriver:Navigate', { url }),
    tab: async () => { const { handle } = await send('WebDriver:NewWindow', { type: 'tab' }); await send('WebDriver:SwitchToWindow', { handle }); return handle; },
    show: handle => send('WebDriver:SwitchToWindow', { handle }),
    act: actions => send('WebDriver:PerformActions', { actions }),
    close: async () => {
      send('Marionette:Quit', { flags: ['eForceQuit'] }).catch(() => {});
      await Promise.race([new Promise(resolve => child.once('exit', resolve)), pause(5000)]);
      child.kill('SIGKILL');
      socket.destroy();
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  };
}
module.exports = { launch, findFirefox, pause };

'use strict';
// A real browser for the page tests: headless Chrome or Chromium driven over the DevTools protocol (no dependency; Node's global
// WebSocket), a local http server that serves the page exactly as the panel builds it (the same policy, the same scripts), and a host
// stand-in that answers the page with the real TranscriptSession. The page gets a stub of `acquireVsCodeApi` and every message it posts
// reaches `onMessage`. Heavy: tests that use it run under `nice`, with their own bounds, and stop the browser and the server in `after`.
// A machine without a browser skips these tests with the reason (set FAMILIAR_BROWSER to a Chrome or Chromium executable).
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { buildHtml } = require('../../src/core/panel-html');
const { tempDir } = require('../core/helpers');
const { guardInstance } = require('../support/instance-guard');

const REPO = path.resolve(__dirname, '..', '..');
const LAUNCH_TIMEOUT_MS = 20000;
const CALL_TIMEOUT_MS = 30000;
const BUILD_TIMEOUT_MS = 120000;
const PROTOCOL = 1;

/**
 * The link modifier of the machine the browser runs on (src/core/link-gesture.js): Cmd on macOS, Ctrl elsewhere. `key` and `other` are the
 * event properties that open a link and do not, `bit` and `otherBit` the same for the DevTools protocol, `hint` and `alt` the tooltip names.
 */
const LINK = Object.freeze(process.platform === 'darwin'
  ? { key: 'metaKey', other: 'ctrlKey', bit: 4, otherBit: 2, hint: 'Cmd', alt: 'Option' }
  : { key: 'ctrlKey', other: 'metaKey', bit: 2, otherBit: 4, hint: 'Ctrl', alt: 'Alt' });

/** The browser executable to use, or undefined. */
function findBrowser() {
  if (process.env.FAMILIAR_BROWSER) return fs.existsSync(process.env.FAMILIAR_BROWSER) ? process.env.FAMILIAR_BROWSER : undefined;
  const byPlatform = {
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'],
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'],
    win32: [`${process.env['ProgramFiles'] || 'C:\\Program Files'}\\Google\\Chrome\\Application\\chrome.exe`, `${process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'}\\Google\\Chrome\\Application\\chrome.exe`, `${process.env.LOCALAPPDATA || ''}\\Google\\Chrome\\Application\\chrome.exe`],
  };
  return (byPlatform[process.platform] || []).find((file) => fs.existsSync(file));
}

/** The newest modification time under `dir` (recursive), for the stale check of the build output. */
function newest(dir) {
  let latest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    latest = Math.max(latest, entry.isDirectory() ? newest(full) : fs.statSync(full).mtimeMs);
  }
  return latest;
}

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Build the page files when they are missing or older than their sources (dist/webview and the extension are git-ignored build output).
 * Test files run in parallel processes, so one of them builds under a lock folder and the others wait for it; a lock older than the
 * build timeout is a leftover of a crashed run and is taken over.
 */
function ensureBuilt() {
  const out = path.join(REPO, 'dist', 'webview', 'transcript.js');
  const fresh = () => fs.existsSync(out) && fs.statSync(out).mtimeMs >= Math.max(newest(path.join(REPO, 'src')), fs.statSync(path.join(REPO, 'esbuild.js')).mtimeMs);
  if (fresh()) return;
  const lock = path.join(REPO, '.cache', 'webview-build.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const end = Date.now() + BUILD_TIMEOUT_MS * 2;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      if (fresh()) return;
      if (Date.now() - fs.statSync(lock).mtimeMs > BUILD_TIMEOUT_MS) fs.rmdirSync(lock);
      if (Date.now() > end) throw new Error('waited too long for another process to build the page');
      sleepSync(200);
    }
  }
  try {
    const result = spawnSync(process.execPath, ['esbuild.js'], { cwd: REPO, timeout: BUILD_TIMEOUT_MS, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`the build failed: ${result.stderr || result.error}`);
  } finally {
    fs.rmdirSync(lock);
  }
}

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener('message', (event) => this.onMessage(JSON.parse(event.data)));
  }

  onMessage(message) {
    if (message.id !== undefined) {
      const call = this.pending.get(message.id);
      if (!call) return;
      this.pending.delete(message.id);
      clearTimeout(call.timer);
      if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`));
      else call.resolve(message.result);
      return;
    }
    for (const fn of this.listeners.get(message.method) || []) fn(message.params, message.sessionId);
  }

  send(method, params = {}, sessionId) {
    const id = (this.id += 1);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method}: no answer in ${CALL_TIMEOUT_MS} ms`)); }, CALL_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer, method });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
}

/**
 * Start the browser; resolves `{ cdp, close, profile }`. `close` ends the browser and removes its profile; so does this process ending
 * by any means (instance-guard.js) and, as a safety, TTL.
 */
async function launchBrowser(executable, { ttlMs = 600000 } = {}) {
  const profile = tempDir('test-browser-');
  const args = [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ];
  if (typeof process.getuid === 'function' && process.getuid() === 0) args.unshift('--no-sandbox');
  const guard = guardInstance(profile);
  const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const stop = () => guard.release();
  const ttl = setTimeout(stop, ttlMs);
  ttl.unref();
  const url = await new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => { stop(); reject(new Error('the browser did not say where it listens')); }, LAUNCH_TIMEOUT_MS);
    child.stderr.on('data', (chunk) => {
      text += chunk.toString();
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(text);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('exit', () => { clearTimeout(timer); reject(new Error('the browser exited at start')); });
  });
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', () => reject(new Error('cannot open the DevTools socket')), { once: true }); });
  const cdp = new Cdp(socket);
  return {
    cdp,
    profile,
    async close() {
      clearTimeout(ttl);
      try { socket.close(); } catch { /* closed */ }
      await stop();
      // macOS: a helper the browser leaves running (GoogleUpdater) inherited stderr, and the open pipe kept the test file alive for minutes.
      // Elsewhere the wait for the pipe stays: it lets the browser's processes end before the next test file starts.
      if (process.platform === 'darwin') child.stderr.destroy();
    },
  };
}

const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json' };

/** A local server for the page: `/` is the panel HTML as the host builds it, `/media/panel/*` and `/dist/webview/*` the built files. */
/** `extra` is more options of `buildHtml` (the rooms the host keeps from the first paint). */
function startServer({ title = 'Session', composer = false, cards = false, extra = {} } = {}) {
  const nonce = 'abcdef0123456789abcdef0123456789';
  let origin;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    // An empty document of the same origin, for a test that writes the page into it as Visual Studio Code does.
    if (url.pathname === '/empty') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!DOCTYPE html><title>empty</title>');
      return;
    }
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(buildHtml({
        ...extra, cspSource: origin, nonce, title, scriptUri: `${origin}/media/panel/panel.js`, styleUri: `${origin}/media/panel/panel.css`, historyUri: `${origin}/media/panel/history.js`, motionUri: `${origin}/media/panel/motion.css`, agentsStyleUri: `${origin}/media/panel/agents.css`, csp: require('../../src/core/render-csp').renderCsp(),
        sqStyleUri: `${origin}/media/panel/sq.css`,
        cardUris: cards ? { logic: `${origin}/media/panel/card-logic.js`, script: `${origin}/media/panel/cards.js`, style: `${origin}/media/panel/cards.css` } : {},
        composerUris: composer ? { logic: `${origin}/media/panel/composer-logic.js`, recall: `${origin}/media/panel/composer-recall.js`, script: `${origin}/media/panel/composer.js`, style: `${origin}/media/panel/composer.css` } : {},
        transcript: { scriptUri: `${origin}/dist/webview/transcript.js`, styleUri: `${origin}/media/panel/transcript.css`, assetBase: `${origin}/dist/webview` },
      }));
      return;
    }
    const m = /^\/(media\/panel|dist\/webview)\/([A-Za-z0-9_./-]+)$/.exec(url.pathname);
    const file = m && path.join(REPO, m[1], m[2]);
    if (!file || m[2].includes('..') || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    origin = `http://127.0.0.1:${server.address().port}`;
    resolve({ origin, close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }) });
  }));
}

/** Injected before the page's own scripts: the VS Code api stub, a long-task recorder, a CSP violation recorder, the files that did not arrive. */
const PRELUDE = `
  window.__long = []; window.__csp = []; window.__errors = []; window.__lost = [];
  window.addEventListener('error', (e) => { const t = e.target; if (t && (t.tagName === 'LINK' || t.tagName === 'SCRIPT')) window.__lost.push(t.href || t.src); }, true);
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(e.duration))).observe({ entryTypes: ['longtask'] }); } catch (e) {}
  document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI + ' ' + (e.sourceFile || '') + ':' + (e.lineNumber || '') + ' ' + String(e.sample || '').slice(0, 60)));
  window.addEventListener('error', (e) => window.__errors.push(String(e.message) + ' ' + (e.error && e.error.stack ? e.error.stack.split('\\n').slice(0, 4).join(' | ') : '')));
  window.addEventListener('unhandledrejection', (e) => window.__errors.push(String(e.reason)));
  window.acquireVsCodeApi = () => ({
    postMessage: (m) => window.__hostPost(JSON.stringify(m)),
    getState: () => window.__saved,
    setState: (s) => { window.__saved = JSON.parse(JSON.stringify(s)); },
  });
`;

/** A page of the panel: `open()` loads it, `post(message)` plays a host message, `evaluate(expression)` runs in the page. */
class PageSession {
  constructor(cdp, targetId, sessionId, server) {
    this.cdp = cdp;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.server = server;
    this.onMessage = undefined;
  }

  send(method, params) {
    return this.cdp.send(method, params, this.sessionId);
  }

  async evaluate(expression, { awaitPromise = true } = {}) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    if (exceptionDetails) throw new Error(`page: ${(exceptionDetails.exception && exceptionDetails.exception.description) || exceptionDetails.text}`);
    return result.value;
  }

  /** Play a message of the host into the page (`v` and nothing else added). */
  post(message) {
    return this.evaluate(`window.postMessage(${JSON.stringify({ v: PROTOCOL, ...message })}, '*'), true`);
  }

  /** The page's saved state (`setState`). */
  saved() {
    return this.evaluate('window.__saved || null');
  }

  async waitFor(expression, { ms = 10000, what = expression } = {}) {
    const end = Date.now() + ms;
    for (;;) {
      if (await this.evaluate(`Boolean(${expression})`)) return;
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  /**
   * The layout at rest: every animation that runs once has ended. The load bar and the working marks take several turns (the load bar
   * ten, 12 seconds), so a wait for every animation would wait for them too.
   */
  settled() {
    return this.evaluate('Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations === 1).map((a) => a.finished.catch(() => undefined))).then(() => true)');
  }

  /** Two animation frames: what the page drew is on screen. */
  frames() {
    return this.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
  }

  close() {
    return this.cdp.send('Target.closeTarget', { targetId: this.targetId }).catch(() => undefined);
  }
}

/** Open a new page. Set `page.onMessage` to a function that gets what the page posts to the host, then `load(page)`. */
async function openPage(browser, server, { width = 1000, height = 800, dpr = 1, theme = 'vscode-light' } = {}) {
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const page = new PageSession(cdp, targetId, sessionId, server);
  cdp.on('Runtime.bindingCalled', (params, session) => {
    if (session === sessionId && params.name === '__hostPost' && page.onMessage) page.onMessage(JSON.parse(params.payload));
  });
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Performance.enable');
  // Motion is on unless a test asks otherwise: the Windows runner has animations off, which the browser reports as reduced motion.
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  await page.send('Runtime.addBinding', { name: '__hostPost' });
  // The theme class is on the body before any script of the page runs, as in Visual Studio Code: the observer fires between parsing and the first script.
  const themed = `new MutationObserver((_, o) => { if (document.body) { document.body.classList.add('${theme}'); o.disconnect(); } }).observe(document, { childList: true, subtree: true });`;
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `${PRELUDE}\n${themed}` });
  return page;
}

/** Tries of one `load`: the first, and the reload a person would press. */
const LOAD_TRIES = 2;
/** What a page that did not reveal says of itself, for the error message. */
const PAGE_STATE = `({ readyState: document.readyState, lost: window.__lost, errors: window.__errors,
  unstyled: [...document.querySelectorAll('link[rel="stylesheet"]')].filter((l) => !l.sheet).map((l) => l.href) })`;

/**
 * Navigate `page` to the panel and wait until it has revealed itself. It ends in one of two states: revealed, or `html[data-failed]` (a
 * stylesheet or script did not arrive; panel-boot.js shows its sentence with Reload panel and stays so for good). Waiting for the reveal alone
 * timed out on that second state and said nothing about it. On it this does what the person does, reloads once, and names what was lost;
 * a file that is really missing fails both tries.
 */
async function load(page) {
  // A document whose first bytes have not arrived has no root element yet: the first wait looks at it that early.
  const failed = 'document.documentElement && document.documentElement.dataset.failed';
  for (let tries = 1; ; tries += 1) {
    await page.send('Page.navigate', { url: `${page.server.origin}/` });
    try {
      await page.waitFor(`window.familiarPanel && window.familiarTranscript || ${failed}`, { what: 'the page scripts' });
      await page.waitFor(`document.documentElement.dataset.ready || ${failed}`, { what: 'the reveal of the page' });
    } catch (err) {
      throw new Error(`${err.message}: ${JSON.stringify(await page.evaluate(PAGE_STATE))}`);
    }
    if (await page.evaluate('Boolean(document.documentElement.dataset.ready)')) return;
    const state = JSON.stringify(await page.evaluate(PAGE_STATE));
    if (tries === LOAD_TRIES) throw new Error(`the page did not load in ${LOAD_TRIES} tries: ${state}`);
    console.warn(`the page did not load, reloading it: ${state}`);
    // Leave the failed document first, so the next waits cannot read its state.
    await page.send('Page.navigate', { url: 'about:blank' });
  }
}

/**
 * Register a failing test when a browser is required (`FAMILIAR_REQUIRE_BROWSER=1`, set by CI) and none was found, so a runner without one
 * cannot pass by skipping. `test` is `node:test`'s function.
 */
function requireBrowser(test, executable) {
  if (!executable && process.env.FAMILIAR_REQUIRE_BROWSER === '1') {
    test('a Chrome or Chromium is required here (FAMILIAR_REQUIRE_BROWSER=1)', () => { throw new Error('no browser found; set FAMILIAR_BROWSER to an executable'); });
  }
}

module.exports = { requireBrowser, findBrowser, ensureBuilt, launchBrowser, startServer, openPage, load, PROTOCOL, REPO, LINK, os };

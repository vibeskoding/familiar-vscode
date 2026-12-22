'use strict';
// The Agents pane, the inline transcript of an Agent row and the closed group that keeps its running agents, in a real browser: the built
// page script and the panel's own policy, with a stand-in host that answers `agents.*` with canned (schema-checked) messages. Not a mock
// of the page. Set FAMILIAR_SHOTS=<folder> to also write a screenshot per state there (for design review).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const { composerSession } = require('../support/composer-session');
const menu = require('../../src/core/composer-menu');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SHOTS = process.env.FAMILIAR_SHOTS;
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

/** Write `transcript` and open the page on it with the stand-in host; every `agents.*` message the page sends is kept in `sent`. */
async function open(transcript, { width = 1000, height = 800, working = null, live } = {}) {
  const file = path.join(tempDir('test-agents-page-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file, working, live });
  const page = await browser.openPage(chrome, server, { width, height });
  const handler = stand.attach(page);
  const sent = [];
  page.onMessage = (message) => {
    if (message.type.startsWith('agents.') || message.type === 'composer.terminal') sent.push(message);
    handler(message);
  };
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0 || document.getElementById('tx-status').textContent !== ''", { what: 'the first items' });
  await applyTheme(page);
  await page.frames();
  return { page, stand, sent, done: () => page.close() };
}

const text = (page, selector) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent.trim())`);
const count = (page, selector) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const click = (page, selector, index = 0) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${index}].click(), true`);
const key = (page, selector, name) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(name)}, bubbles: true, cancelable: true })), true`);
const post = (page, type, payload) => page.post(protocol.message(type, payload));
const kinds = (sent, type) => sent.filter((m) => m.type === type);

async function clean(page) {
  assert.deepEqual(await page.evaluate('window.__errors'), []);
  assert.deepEqual((await page.evaluate('window.__csp')).filter((v) => !/mermaid/.test(v)), []);
}

/** Stand-in values for the `--vscode-*` variables the tokens name (the page has none outside the editor); also what the screenshots use. */
const THEME = {
  '--vscode-foreground': '#cccccc', '--vscode-descriptionForeground': '#9d9d9d', '--vscode-editor-background': '#1f1f1f', '--vscode-panel-border': '#2b2b2b',
  '--vscode-focusBorder': '#0078d4', '--vscode-toolbar-hoverBackground': '#2a2d2e', '--vscode-icon-foreground': '#c5c5c5', '--vscode-progressBar-background': '#0e70c0',
  '--vscode-editorWidget-border': '#454545', '--vscode-widget-border': '#454545', '--vscode-quickInput-background': '#252526', '--vscode-widget-shadow': '#00000080',
  '--vscode-list-hoverBackground': '#2a2d2e', '--vscode-list-activeSelectionBackground': '#04395e', '--vscode-list-activeSelectionForeground': '#ffffff',
  '--vscode-textCodeBlock-background': '#2b2b2b', '--vscode-errorForeground': '#f48771', '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace',
};

const applyTheme = (page) => page.evaluate(`Object.entries(${JSON.stringify(THEME)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);

async function shot(page, name) {
  if (!SHOTS) return;
  await page.frames();
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

const plain = () => {
  const t = new Transcript();
  t.user('hello');
  t.text('hi');
  return t;
};

const ROWS = [
  { ref: 'a1', kind: 'main', depth: 0, label: '', task: '', state: 'working', last: 'Edit src/a.js', ms: 61000 },
  { ref: 'a2', kind: 'agent', depth: 1, label: 'reviewer', task: 'Check the parser', state: 'running', tokens: 221700, tools: 14, ms: 65000, last: 'Read /p/a.js' },
  { ref: 'a3', kind: 'agent', depth: 2, label: 'helper', task: '<img src=x onerror="window.__pwned=1">', state: 'running', tools: 1, ms: 5000 },
  { ref: 'a4', kind: 'agent', depth: 1, label: 'explorer', task: 'Look around', state: 'done', tokens: 4200, tools: 1, ms: 12000 },
  { ref: 'a5', kind: 'command', depth: 0, label: 'Build', task: 'npm run build', state: 'running', ms: 3000 },
  { ref: 'a6', kind: 'command', depth: 0, label: 'Lint', task: 'npm run lint', state: 'failed', ms: 9000 },
];
const runningOf = (rows) => rows.filter((r) => r.kind !== 'main' && r.state === 'running').length;

async function openDialog(page, rows = ROWS) {
  await post(page, 'agents.show', {});
  await page.waitFor("document.querySelector('.agt-layer') && !document.querySelector('.agt-layer').hidden", { what: 'the dialog' });
  await post(page, 'agents.rows', { rev: 1, rows, running: runningOf(rows) });
  await page.waitFor("document.querySelector('.agt-row') || !document.querySelector('.agt-empty').hidden", { what: 'the rows' });
}

test('the page at rest holds no Agents DOM; the first open builds the dialog once', { skip }, async () => {
  const { page, done } = await open(plain());
  try {
    assert.equal(await count(page, '.agt-layer, .agt-dialog, .agt-row'), 0, 'nothing is built before the first open');
    await openDialog(page);
    assert.equal(await count(page, '.agt-layer'), 1);
    await key(page, '.agt-dialog', 'Escape');
    await openDialog(page);
    assert.equal(await count(page, '.agt-layer'), 1, 'the second open reuses it');
  } finally {
    await done();
  }
});

test('the dialog: roles, the main agent, agents as a tree, commands in their own list; figures with the time first, last actions, hostile text as text', { skip }, async () => {
  const { page, sent, done } = await open(plain());
  try {
    await openDialog(page);
    assert.deepEqual(kinds(sent, 'agents.open').map((m) => m.open), [true]);
    assert.deepEqual(await page.evaluate("(() => { const d = document.querySelector('.agt-dialog'); return [d.getAttribute('role'), d.getAttribute('aria-modal'), d.getAttribute('aria-labelledby'), document.getElementById('agents-title').textContent]; })()"), ['dialog', 'true', 'agents-title', 'Agents']);
    assert.deepEqual(await text(page, '.agt-count'), ['3'], 'running agents and commands; the main agent is not counted');
    assert.deepEqual(await text(page, '.agt-name'), ['Main agent', 'reviewer', 'helper', 'explorer', 'npm run build', 'npm run lint']);
    assert.deepEqual(await text(page, '.agt-task'), ['', 'Check the parser', '<img src=x onerror="window.__pwned=1">', 'Look around', '', '']);
    assert.deepEqual(await text(page, '.agt-tally'), ['1m 1s', '1m 5s · 221.7k tokens · 14 tools', '5s · 1 tool', '12s · 4.2k tokens · 1 tool', '3s · running', '9s · failed'], 'the elapsed time first; an absent figure is left out with its dot');
    assert.deepEqual(await text(page, '.agt-last:not([hidden])'), ['Last: Edit src/a.js', 'Last: Read /p/a.js']);
    assert.deepEqual(await text(page, '.agt-section'), ['Background tasks']);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-list')].map((l) => [l.getAttribute('role'), l.children.length])"), [['list', 4], ['list', 2]]);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-item')].map((e) => e.style.getPropertyValue('--agt-depth'))"), ['0', '0', '1', '0', '0', '0']);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-row')].map((e) => e.dataset.state)"), ['working', 'running', 'running', 'done', 'running', 'failed']);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-row')].map((e) => e.getAttribute('aria-expanded'))"), ['false', 'false', 'false', 'false', 'false', 'false']);
    assert.equal(await count(page, '.agt-dialog img, .agt-dialog script, .agt-dialog [onerror]'), 0);
    assert.equal(await page.evaluate('window.__pwned === undefined'), true);
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a1', 'the focus goes to the first row');
    assert.equal(await page.evaluate("document.querySelector('.agt-row').getAttribute('aria-label')"), 'Main agent, Working');
    const surface = await page.evaluate("(() => { const s = getComputedStyle(document.querySelector('.agt-dialog')); const l = document.querySelector('.agt-layer').getBoundingClientRect(); const d = document.querySelector('.agt-dialog').getBoundingClientRect(); return [s.borderTopWidth, Math.round(d.width), Math.abs((d.left + d.width / 2) - (l.left + l.width / 2)) < 1, d.height <= l.height * 0.8 + 1]; })()");
    assert.deepEqual(surface, ['1px', 480, true, true], 'one border, the fixed width, centred, at most 80 % of the height');
    assert.equal(await count(page, '.agt-dialog .agt-dialog, .agt-scroll .agt-scroll, .agt-detail .agt-detail'), 0);
    await clean(page);
    await shot(page, 'dialog-1000');
  } finally {
    await done();
  }
});

test('the empty state shows only its words; at 320 px the dialog fits the panel, scrolls inside and cuts no figure', { skip }, async () => {
  const { page, done } = await open(plain(), { width: 320, height: 600 });
  try {
    await openDialog(page, [ROWS[0]]);
    assert.deepEqual(await text(page, '.agt-empty'), ['No agents are running']);
    assert.equal(await count(page, '.agt-row'), 0, 'the main agent alone is not listed');
    await shot(page, 'dialog-empty-320');
    const many = [ROWS[0], ...Array.from({ length: 40 }, (_, i) => ({ ref: `b${i}`, kind: 'agent', depth: 1, label: 'reviewer', task: `A long task description number ${i} that has to be cut`, state: 'running', tokens: 221700, tools: 14, ms: 65000 }))];
    await post(page, 'agents.rows', { rev: 2, rows: many, running: 40 });
    await page.waitFor("document.querySelectorAll('.agt-row').length === 41", { what: 'rows' });
    const box = await page.evaluate(`(() => {
      const d = document.querySelector('.agt-dialog').getBoundingClientRect(); const s = document.querySelector('.agt-scroll');
      const cut = [...document.querySelectorAll('.agt-tally')].filter((e) => e.scrollWidth > e.clientWidth).length;
      const names = [...document.querySelectorAll('.agt-line')].filter((e) => e.scrollWidth > e.clientWidth).length;
      return [Math.round(d.left), Math.round(d.width), document.documentElement.scrollWidth <= 320, d.height <= 600 * 0.8 + 1, s.scrollHeight > s.clientHeight, cut, names > 0];
    })()`);
    assert.deepEqual(box, [16, 288, true, true, true, 0, true], 'the panel minus the margin, within 80 %, an inner scroll, no figure cut, the long task cut');
    await shot(page, 'dialog-320');
    await clean(page);
  } finally {
    await done();
  }
});

test('choosing a row opens its detail under it (prompt, tool calls, Open transcript); Stop agent is disabled with its reason and a terminal step', { skip }, async () => {
  const { page, sent, done } = await open(plain());
  try {
    await openDialog(page);
    await click(page, '.agt-row', 1);
    await page.waitFor("document.querySelector('.agt-item .agt-detail')", { what: 'the detail' });
    assert.deepEqual(kinds(sent, 'agents.detail').map((m) => m.ref), ['a2']);
    assert.equal(await page.evaluate("document.querySelector('.agt-row[data-ref=\"a2\"]').getAttribute('aria-expanded')"), 'true');
    assert.equal(await page.evaluate("document.querySelector('.agt-detail').parentElement === document.querySelector('.agt-row[data-ref=\"a2\"]').parentElement"), true, 'the detail sits inside the chosen row\'s own item');
    await post(page, 'agents.detail', { ref: 'a2', prompt: 'Review <b>the</b> parser', calls: Array.from({ length: 60 }, (_, i) => ({ kind: 'read', target: `/p/f${i}.js` })), total: 60, canOpen: true, canStop: false });
    await page.waitFor("document.querySelector('.agt-prompt')", { what: 'the prompt' });
    assert.deepEqual(await text(page, '.agt-prompt'), ['Review <b>the</b> parser']);
    assert.equal(await count(page, '.agt-call'), 50, 'the last 50 calls');
    assert.deepEqual(await text(page, '.agt-detail .link-button'), ['Show 10 earlier calls', 'Stop it in the terminal']);
    await click(page, '[data-act="calls-earlier"]');
    assert.equal(await count(page, '.agt-call'), 60);
    assert.equal(await page.evaluate("document.querySelector('.agt-btn.danger').getAttribute('aria-disabled')"), 'true');
    assert.deepEqual(await text(page, '#agt-stop-reason'), ['Stopping one agent is not available in this version']);
    await click(page, '.agt-btn.danger');
    await click(page, '[data-act="transcript"]');
    await click(page, '[data-act="terminal"]');
    await page.frames();
    assert.deepEqual(kinds(sent, 'agents.transcript').map((m) => m.ref), ['a2']);
    assert.equal(sent.filter((m) => m.type === 'composer.terminal').length, 1);
    assert.equal(sent.filter((m) => /stop/.test(m.type)).length, 0, 'the disabled button sends nothing');
    await click(page, '.agt-row', 1);
    assert.equal(await count(page, '.agt-detail'), 0, 'choosing the row again folds the detail');
    await click(page, '.agt-row', 3);
    await post(page, 'agents.detail', { ref: 'a4', prompt: null, calls: [], total: 0, canOpen: false, canStop: false });
    await page.waitFor("document.querySelector('.agt-prompt')", { what: 'the second detail' });
    assert.equal(await count(page, '.agt-btn'), 0, 'a finished agent has no Stop');
    assert.deepEqual(await text(page, '.agt-prompt'), ['The prompt is not available']);
    await clean(page);
  } finally {
    await done();
  }
});

test('a background command shows its output, kept in place while it updates, with earlier output on request; output is text, never markup', { skip }, async () => {
  const { page, sent, done } = await open(plain());
  try {
    await openDialog(page);
    await click(page, '.agt-row', 4);
    await page.waitFor("document.querySelector('.agt-detail')", { what: 'the detail' });
    assert.deepEqual(kinds(sent, 'agents.output').map((m) => [m.ref, m.bytes]), [['a5', undefined]]);
    await post(page, 'agents.outputText', { ref: 'a5', state: 'ok', text: 'step 1\n<img src=x onerror="window.__pwned=2">\n', bytes: 100, size: 400, more: true });
    await page.waitFor("document.querySelector('.agt-output')", { what: 'the output' });
    assert.equal(await count(page, '.agt-output img'), 0);
    await page.evaluate("document.querySelector('.agt-output').dataset.same = '1', true");
    await post(page, 'agents.outputText', { ref: 'a5', state: 'ok', text: 'step 1\nstep 2\n', bytes: 100, size: 410, more: true });
    await page.waitFor("document.querySelector('.agt-output').textContent.includes('step 2')", { what: 'the new output' });
    assert.equal(await page.evaluate("document.querySelector('.agt-output').dataset.same"), '1', 'the same node: a live output is patched, not rebuilt');
    await click(page, '[data-act="output-earlier"]');
    await click(page, '[data-act="output-refresh"]');
    await page.frames();
    assert.deepEqual(kinds(sent, 'agents.output').slice(1).map((m) => m.bytes), [400, 100]);
    await post(page, 'agents.outputText', { ref: 'a5', state: 'gone', text: '', bytes: 0, size: 0, more: false });
    await page.waitFor("document.querySelector('.agt-detail p.muted')?.textContent === 'The output file is not available'", { what: 'the gone state' });
    await clean(page);
  } finally {
    await done();
  }
});

test('modal: the rest of the panel is inert, Tab wraps inside, Esc closes, a click on the backdrop closes but one inside does not; focus returns to the opener', { skip }, async () => {
  const { page, sent, done } = await open(plain());
  try {
    await page.evaluate("document.getElementById('history').focus(), true");
    await openDialog(page);
    assert.equal(await page.evaluate("[...document.getElementById('panel').children].filter((c) => !c.classList.contains('agt-layer')).every((c) => c.inert)"), true, 'every other region of the panel is inert');
    await page.evaluate("document.getElementById('history').focus(), true");
    assert.notEqual(await page.evaluate('document.activeElement.id'), 'history', 'the header cannot take the focus');
    // Tab wraps: the stops are the close cross, then the one row with the roving tab stop; forward from the last goes to the first, Shift+Tab back.
    const tab = (shift) => page.evaluate(`document.querySelector('.agt-dialog').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: ${shift}, bubbles: true, cancelable: true })), true`);
    await page.evaluate("document.querySelector('.agt-row').focus(), true");
    await tab(false);
    assert.equal(await page.evaluate("document.activeElement.className.includes('agt-close')"), true, 'forward from the last stop wraps to the close cross');
    await tab(true);
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a1', 'backward from the first stop wraps to the last');
    // A click inside does not close; on the backdrop it does.
    await click(page, '.agt-row', 1);
    assert.equal(await page.evaluate("document.querySelector('.agt-layer').hidden"), false);
    await page.evaluate("(() => { const l = document.querySelector('.agt-layer'); l.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); l.click(); })(), true");
    assert.equal(await page.evaluate("document.querySelector('.agt-layer').hidden"), true);
    assert.equal(await page.evaluate('document.activeElement.id'), 'history', 'the focus is back where it was');
    assert.deepEqual(await page.evaluate("[...document.getElementById('panel').children].some((c) => c.inert)"), false, 'nothing stays inert');
    assert.deepEqual(kinds(sent, 'agents.open').map((m) => m.open), [true, false]);
    // Esc from anywhere closes.
    await openDialog(page);
    await page.evaluate("document.body.focus(), document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })), true");
    assert.equal(await page.evaluate("document.querySelector('.agt-layer').hidden"), true);
    // Close cross.
    await openDialog(page);
    await click(page, '.agt-close');
    assert.equal(await page.evaluate("document.querySelector('.agt-layer').hidden"), true);
    assert.deepEqual(kinds(sent, 'agents.open').map((m) => m.open), [true, false, true, false, true, false]);
  } finally {
    await done();
  }
});

test('keyboard: arrows, Home and End move between rows with one tab stop; moving does not choose', { skip }, async () => {
  const { page, done } = await open(plain());
  try {
    await openDialog(page);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-row')].map((e) => e.tabIndex)"), [0, -1, -1, -1, -1, -1], 'roving tab stop');
    await key(page, '.agt-row', 'ArrowDown');
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a2');
    await key(page, '.agt-row[data-ref="a2"]', 'End');
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a6');
    await key(page, '.agt-row[data-ref="a6"]', 'ArrowDown');
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a6', 'no wrap past the end');
    await key(page, '.agt-row[data-ref="a6"]', 'Home');
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a1');
    assert.equal(await count(page, '.agt-row[aria-expanded="true"]'), 0);
  } finally {
    await done();
  }
});

test('live: a second-by-second update patches the same nodes, keeps the focus and the open detail, counts the elapsed time, announces a finished row', { skip }, async () => {
  const { page, done } = await open(plain());
  try {
    await openDialog(page);
    await page.evaluate("[...document.querySelectorAll('.agt-row')].forEach((e, i) => { e.dataset.tag = String(i); }), true");
    await click(page, '.agt-row', 1);
    await post(page, 'agents.detail', { ref: 'a2', prompt: 'p', calls: [], total: 14, canOpen: true, canStop: false });
    await page.waitFor("document.querySelector('.agt-prompt')", { what: 'the detail' });
    await page.evaluate("document.querySelector('.agt-row[data-ref=\"a4\"]').focus(), true");
    const before = (await text(page, '.agt-tally'))[1];
    await page.waitFor(`document.querySelectorAll('.agt-tally')[1].textContent !== ${JSON.stringify(before)}`, { what: 'the clock counting', timeout: 4000 });
    // Rows change: a2 finishes, a new agent appears first among the running ones, the order changes.
    const next = [ROWS[0], { ...ROWS[2], ref: 'a7', label: 'newcomer', task: 'fresh', depth: 1 }, ROWS[2], { ...ROWS[1], state: 'done', tokens: 230000 }, ...ROWS.slice(3)];
    await post(page, 'agents.rows', { rev: 2, rows: next, running: runningOf(next) });
    await page.waitFor("document.querySelector('.agt-count').textContent === '3'", { what: 'the count' });
    assert.deepEqual(await text(page, '.agt-name').then((n) => n.slice(0, 4)), ['Main agent', 'newcomer', 'helper', 'reviewer']);
    assert.deepEqual(await page.evaluate("['a1', 'a2', 'a4'].map((r) => document.querySelector('.agt-row[data-ref=\"' + r + '\"]').dataset.tag)"), ['0', '1', '3'], 'the same nodes, patched');
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a4', 'the focus stays on the row it was on');
    assert.equal(await count(page, '.agt-detail'), 1, 'the open detail stays');
    assert.equal(await page.evaluate("document.querySelector('.agt-row[data-ref=\"a2\"]').dataset.state"), 'done');
    await page.waitFor("document.querySelector('.agt-dialog .sr-only').textContent === 'reviewer finished'", { what: 'the announcement' });
    await post(page, 'agents.rows', { rev: 3, rows: [ROWS[0]], running: 0 });
    await page.waitFor("document.querySelectorAll('.agt-row').length === 0", { what: 'the empty state' });
    assert.equal(await count(page, '.agt-detail'), 0);
    assert.equal(await page.evaluate("document.querySelector('.agt-count').hidden"), true);
    await clean(page);
  } finally {
    await done();
  }
});

test('a large list: the first 200 rows are drawn, "Show earlier agents" adds a page, an update keeps the nodes and stays fast', { skip }, async () => {
  const { page, done } = await open(plain());
  try {
    const rows = [ROWS[0], ...Array.from({ length: 1500 }, (_, i) => ({ ref: `c${i}`, kind: 'agent', depth: 1, label: 'worker', task: `task ${i}`, state: i % 3 ? 'done' : 'running', tools: i, ms: i * 1000 }))];
    await openDialog(page, rows);
    assert.equal(await count(page, '.agt-row'), 200);
    assert.deepEqual(await text(page, '.agt-more'), ['Show earlier agents']);
    await click(page, '.agt-more');
    assert.equal(await count(page, '.agt-row'), 400);
    await page.evaluate("document.querySelector('.agt-row').dataset.tag = 'kept', true");
    const changed = rows.map((r, i) => (i === 5 ? { ...r, tools: 9999 } : r));
    await post(page, 'agents.rows', { rev: 2, rows: changed, running: runningOf(changed) });
    await page.waitFor("[...document.querySelectorAll('.agt-tally')].some((e) => e.textContent.includes('9999'))", { what: 'the update' });
    assert.equal(await page.evaluate("document.querySelector('.agt-row').dataset.tag"), 'kept');
    // Updating the 400 drawn rows twice takes far less than a frame budget times the rows: nothing is rebuilt.
    const ms = await page.evaluate(`(() => { const t0 = performance.now(); window.postMessage({ v: ${protocol.PROTOCOL_VERSION}, type: 'agents.rows', rev: 3, rows: ${JSON.stringify(changed)}, running: 500 }, '*'); return new Promise((r) => setTimeout(() => r(performance.now() - t0), 0)); })()`);
    assert.ok(ms < 500, `an update of a large list took ${Math.round(ms)} ms`);
    await clean(page);
  } finally {
    await done();
  }
});

test('Bookmarks keeps its pane form: it opens beside the chat, and the dialog opens over it and leaves it open when it closes', { skip }, async () => {
  const { page, done } = await open(plain());
  try {
    await click(page, '#bookmark');
    await page.waitFor("!document.getElementById('pane').hidden", { what: 'the Bookmarks pane' });
    assert.equal(await count(page, '.agt-layer'), 0);
    await openDialog(page);
    await key(page, '.agt-dialog', 'Escape');
    assert.deepEqual(await page.evaluate("[document.getElementById('pane').hidden, document.getElementById('panel').dataset.pane]"), [false, 'open']);
    await clean(page);
  } finally {
    await done();
  }
});

test('the chip opens the dialog, and so does the Agents row of the Session menu (the host answers both with the same message); Esc sends the focus back to the chip', { skip }, async () => {
  const withComposer = await browser.startServer({ composer: true });
  const file = path.join(tempDir('test-agents-page-'), 's.jsonl');
  fs.writeFileSync(file, plain().text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, withComposer, { width: 900, height: 700 });
  const handler = stand.attach(page);
  const sent = [];
  page.onMessage = (message) => {
    sent.push(message);
    handler(message);
    if (message.type === 'composer.command' && message.id === 'agents') post(page, 'agents.show', {});
  };
  try {
    await browser.load(page);
    await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
    await post(page, 'composer.session', composerSession({ agents: 3 }));
    await page.waitFor("!document.getElementById('cmp-agents').hidden", { what: 'the chip' });
    await page.evaluate("document.getElementById('cmp-agents').focus(), document.getElementById('cmp-agents').click(), true");
    await page.waitFor("document.querySelector('.agt-layer') && !document.querySelector('.agt-layer').hidden", { what: 'the dialog from the chip' });
    await key(page, '.agt-dialog', 'Escape');
    assert.equal(await page.evaluate('document.activeElement.id'), 'cmp-agents', 'the focus returns to the chip');
    assert.equal(sent.filter((m) => m.type === 'composer.command' && m.id === 'agents').length, 1);
    // The Agents row of the Session menu posts the same command, so the host's answer is the same message.
    await page.post({ type: 'composer.menu', sections: menu.build({ handled: new Set(['agents']), facts: { agents: 3, runs: 0, model: 'Opus', effort: 'high', live: true, switches: {} } }), version: 'Familiar 2.0.0 · agent 2.1.353' });
    await page.evaluate("document.getElementById('cmp-cmds').click(), true");
    await page.waitFor("[...document.querySelectorAll('.cmp-row')].some((r) => /^Agents/.test(r.textContent.trim()))", { what: 'the Agents menu row' });
    await page.evaluate("[...document.querySelectorAll('.cmp-row')].find((r) => /^Agents/.test(r.textContent.trim())).click(), true");
    await page.waitFor("document.querySelector('.agt-layer') && !document.querySelector('.agt-layer').hidden", { what: 'the dialog from the menu row' });
    assert.equal(sent.filter((m) => m.type === 'composer.command' && m.id === 'agents').length, 2);
    await click(page, '.agt-close');
    assert.notEqual(await page.evaluate('document.activeElement === document.body'), true, 'the focus is back on a control');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
    await withComposer.close();
  }
});

/** A session whose last turn started a background agent (async launch) and read a file. */
function runningAgentTranscript() {
  const t = new Transcript();
  t.user('go');
  const r = t.tool('Read', { file_path: '/w/repo/src/a.js' });
  t.result(r.id, 'x');
  const a = t.tool('Agent', { subagent_type: 'reviewer', description: 'Check it', prompt: 'p', run_in_background: true });
  t.result(a.id, 'launched', { extra: { toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'agentA1', outputFile: '/x' } } });
  return { t, agentId: a.id };
}

test('FC-CGP-01: a group the user closes while an agent runs keeps the running agent rows under its header; the header opens the whole group', { skip }, async () => {
  const { t } = runningAgentTranscript();
  const { page, done } = await open(t, { working: { since: Date.now(), phase: 'think' }, live: true });
  try {
    await page.waitFor("document.querySelector('.tx-item.group')", { what: 'the group' });
    assert.equal(await page.evaluate("document.querySelector('.group-head').getAttribute('aria-expanded')"), 'true', 'a running group opens by itself');
    assert.equal(await count(page, '.group-rows .row'), 2);
    await click(page, '.group-head');
    await page.waitFor("document.querySelector('.group-head').getAttribute('aria-expanded') === 'false'", { what: 'closed' });
    assert.equal(await page.evaluate("document.querySelector('.group-head .group-chev') !== null"), true);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.group-rows.peek .row')].map((e) => e.dataset.kind)"), ['agent'], 'only the running agent stays');
    assert.equal(await count(page, '.group-rows.peek .row[data-kind="read"]'), 0);
    await click(page, '.group-head');
    await page.waitFor("document.querySelector('.group-head').getAttribute('aria-expanded') === 'true'", { what: 'opened again' });
    assert.equal(await count(page, '.group-rows .row'), 2);
    assert.equal(await count(page, '.group-rows.peek'), 0);
    await clean(page);
  } finally {
    await done();
  }
});

test('an Agent row has no kind word, opens its own transcript read by the call id, and pages earlier items', { skip }, async () => {
  const { t, agentId } = runningAgentTranscript();
  const { page, sent, done } = await open(t, { working: { since: Date.now(), phase: 'think' }, live: true });
  try {
    await page.waitFor("document.querySelector('.row[data-kind=\"agent\"]')", { what: 'the agent row' });
    assert.equal(await count(page, '.row[data-kind="agent"] .kind'), 0, 'the title only (the Read row keeps its word)');
    assert.equal(await count(page, '.row[data-kind="read"] .kind'), 1);
    assert.deepEqual(await text(page, '.row[data-kind="agent"] .desc'), ['reviewer: Check it']);
    await click(page, '.row[data-kind="agent"] .chev');
    await page.waitFor("document.querySelector('.agent-sub')", { what: 'the transcript region' });
    assert.deepEqual(kinds(sent, 'agents.sub').map((m) => m.id), [agentId]);
    assert.deepEqual(await text(page, '.agent-sub'), ['Reading the agent transcript']);
    await post(page, 'agents.subItems', {
      id: agentId, state: 'ok', total: 5, from: 2,
      items: [{ k: 'text', text: 'Looks <b>fine</b>', cut: true }, { k: 'call', kind: 'read', text: '/p/a.js', state: 'done' }, { k: 'call', kind: 'run', text: 'npm test', state: 'failed' }],
    });
    await page.waitFor("document.querySelector('.agent-sub .sub-call')", { what: 'the items' });
    assert.deepEqual(await text(page, '.agent-sub .sub-text .sub-body'), ['Looks <b>fine</b>']);
    assert.deepEqual(await text(page, '.agent-sub .sub-target'), ['/p/a.js', 'npm test']);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agent-sub .sub-mark')].map((e) => e.getAttribute('aria-label'))"), ['done', 'failed']);
    assert.equal(await count(page, '.agent-sub b'), 0);
    assert.deepEqual(await text(page, '.agent-sub .link-button'), ['Show 2 earlier items', 'Show the full text']);
    await click(page, '[data-act="agent-earlier"]');
    await click(page, '[data-act="agent-open"]');
    await page.frames();
    assert.deepEqual(kinds(sent, 'agents.sub').slice(1).map((m) => [m.id, m.before]), [[agentId, 2]]);
    assert.deepEqual(kinds(sent, 'agents.transcript').map((m) => m.ref), [agentId]);
    await post(page, 'agents.subItems', { id: agentId, state: 'ok', total: 5, from: 0, items: [{ k: 'user', text: 'The prompt' }, { k: 'text', text: 'First' }] });
    await page.waitFor("document.querySelectorAll('.agent-sub .sub-text').length === 3", { what: 'the earlier page, before the held ones' });
    assert.deepEqual(await text(page, '.agent-sub .sub-body'), ['The prompt', 'First', 'Looks <b>fine</b>']);
    assert.equal(await count(page, '.agent-sub .link-button[data-act="agent-earlier"]'), 0, 'nothing earlier is left');
    await shot(page, 'agent-row-open');
    await clean(page);
  } finally {
    await done();
  }
});

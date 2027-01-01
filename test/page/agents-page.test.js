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
  '--vscode-textCodeBlock-background': '#2b2b2b', '--vscode-errorForeground': '#f48771', '--vscode-charts-green': '#5fb983', '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace',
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
  { ref: 'a1', kind: 'main', depth: 0, label: '', task: '', state: 'working', model: 'Opus 4', ctx: 90000, ms: 61000 },
  { ref: 'a2', kind: 'agent', depth: 1, label: 'reviewer', task: 'Check the parser', state: 'running', tokens: 221700, tools: 14, ms: 65000, last: 'Read /p/a.js' },
  { ref: 'a3', kind: 'agent', depth: 2, label: 'helper', task: '<img src=x onerror="window.__pwned=1">', state: 'running', tools: 1, ms: 5000 },
  { ref: 'a4', kind: 'agent', depth: 1, label: 'explorer', task: 'Look around', state: 'done', tokens: 4200, tools: 1, ms: 12000 },
  { ref: 'a5', kind: 'command', depth: 0, label: 'Build', task: 'npm run build', state: 'running', ms: 3000 },
  { ref: 'a6', kind: 'command', depth: 0, label: 'Lint', task: 'npm run lint', state: 'failed', ms: 9000 },
];
const runningOf = (rows) => rows.filter((r) => r.kind !== 'main' && r.state === 'running').length;
const DETAIL = { ref: 'a2', prompt: 'Review <b>the</b> parser', report: null, agentType: 'reviewer', model: 'Sonnet 5.5', mode: 'background', total: 14, canOpen: true, canStop: false };
const REPORT = `# Findings\n\nThe parser **fails** on nested lists.\n\n${'A long explanatory line that makes the report longer than its clamp. '.repeat(8)}\n\n- one\n- two`;

/** Open the finished group of each section that has one. */
const showFinished = (page) => page.evaluate("[...document.querySelectorAll('.agt-done-toggle:not([hidden])[aria-expanded=false]')].forEach((e) => e.click()), true");

async function openDialog(page, rows = ROWS) {
  await post(page, 'agents.show', {});
  await page.waitFor("document.querySelector('.agt-layer') && !document.querySelector('.agt-layer').hidden", { what: 'the dialog' });
  await post(page, 'agents.rows', { rev: 1, rows, running: runningOf(rows) });
  await page.waitFor("document.querySelector('.agt-row') || !document.querySelector('.agt-empty').hidden", { what: 'the rows' });
}

/** Open the list, choose the row `index` and answer its detail. */
async function openAgent(page, { index = 1, detail = DETAIL } = {}) {
  await openDialog(page);
  await showFinished(page);
  await click(page, '.agt-row', index);
  await page.waitFor("!document.querySelector('.agt-head-detail').hidden", { what: 'the detail view' });
  if (detail) await post(page, 'agents.detail', detail);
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

test('the list: one line a row, the running agents as a tree, the running background tasks under a divider, the finished ones folded behind their count', { skip }, async () => {
  const { page, sent, done } = await open(plain());
  try {
    await openDialog(page);
    assert.deepEqual(kinds(sent, 'agents.open').map((m) => m.open), [true]);
    assert.deepEqual(await page.evaluate("(() => { const d = document.querySelector('.agt-dialog'); return [d.getAttribute('role'), d.getAttribute('aria-modal'), d.getAttribute('aria-labelledby'), document.getElementById('agents-title').textContent]; })()"), ['dialog', 'true', 'agents-title', 'Agents']);
    assert.deepEqual(await text(page, '.agt-subtitle'), ['2 agents running'], 'the count says how many run');
    assert.deepEqual(await text(page, '.agt-name'), ['Session', 'Check the parser', '<img src=x onerror="window.__pwned=1">', 'Build'], 'running only; a command shows its description');
    assert.deepEqual(await text(page, '.agt-done-toggle'), ['1 finished', '1 finished']);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-done-toggle')].map((e) => e.getAttribute('aria-expanded'))"), ['false', 'false']);
    await shot(page, 'dialog-1000-folded');
    await showFinished(page);
    assert.deepEqual(await text(page, '.agt-name'), ['Session', 'Check the parser', '<img src=x onerror="window.__pwned=1">', 'Look around', 'Build', 'Lint']);
    assert.deepEqual(await text(page, '.agt-sub'), ['Opus 4 · 90k tokens in context'], 'no state word and no "shell" line: only the main row says more than its name');
    assert.equal(await count(page, '.agt-row .agt-kind svg'), 2, 'a command is marked by an icon before its title');
    assert.equal(await page.evaluate("(() => { const r = document.querySelector('.agt-row[data-ref=a5]'); return r.querySelector('.agt-kind').getBoundingClientRect().right <= r.querySelector('.agt-name').getBoundingClientRect().left; })()"), true);
    assert.deepEqual(await page.evaluate("['a2', 'a4', 'a6'].map((r) => document.querySelector('.agt-row[data-ref=' + r + ']').getAttribute('aria-label'))"), ['Check the parser, Running', 'Look around, Finished', 'Shell command · Lint, Failed']);
    assert.equal(await page.evaluate("document.querySelector('.agt-row[data-ref=a6]').title"), 'Lint\nnpm run lint\nShell command · Failed', 'the tooltip has the word and what runs');
    assert.deepEqual(await text(page, '.agt-time'), ['', '1m 5s', '5s', '12s', '3s', '9s'], 'none for the main agent');
    assert.deepEqual(await text(page, '.agt-tokens'), ['', '221.7k tokens', '', '4.2k tokens', '', ''], 'an absent figure is left out');
    assert.deepEqual(await text(page, '.agt-section'), ['1 background task running']);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-list')].map((l) => [l.getAttribute('role'), l.children.length])"), [['list', 3], ['list', 1], ['list', 1], ['list', 1]]);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-item')].map((e) => e.style.getPropertyValue('--agt-depth'))"), ['0', '0', '1', '0', '0', '0']);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-row')].map((e) => e.dataset.state)"), ['working', 'running', 'running', 'done', 'running', 'failed']);
    assert.deepEqual(await page.evaluate("[...new Set([...document.querySelectorAll('.agt-row')].map((e) => Math.round(e.getBoundingClientRect().height)))]"), [28], 'every row is one compact line');
    assert.equal(await count(page, '.agt-row .agt-chev svg'), 6, 'a chevron on every row');
    assert.equal(await count(page, '.agt-dialog img, .agt-dialog script, .agt-dialog [onerror]'), 0);
    assert.equal(await page.evaluate('window.__pwned === undefined'), true);
    assert.equal(await page.evaluate("document.activeElement.className.includes('agt-dialog')"), true, 'the focus rests on the dialog: no outline on open');
    assert.equal(await page.evaluate("document.querySelector('.agt-row').getAttribute('aria-label')"), 'Session, Working');
    const geometry = await page.evaluate(`(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect();
      const d = box('.agt-dialog'); const l = box('.agt-layer');
      const tick = getComputedStyle(document.querySelectorAll('.agt-item[data-kind="agent"]')[0], '::before');
      const divider = getComputedStyle(document.querySelector('.agt-section'));
      return [Math.round(d.width), Math.abs((d.top + d.height / 2) - (l.top + l.height / 2)) < 1, Math.abs((d.left + d.width / 2) - (l.left + l.width / 2)) < 1, d.height < l.height, tick.borderInlineStartWidth, divider.borderTopWidth,
        Math.round(parseFloat(getComputedStyle(document.querySelector('.agt-title')).fontSize)), getComputedStyle(document.querySelector('.agt-title')).fontWeight, getComputedStyle(document.querySelector('.agt-layer')).backgroundColor !== 'rgba(0, 0, 0, 0)'];
    })()`);
    assert.deepEqual(geometry, [560, true, true, true, '1px', '1px', 14, '600', true], 'width 560, centred both ways, the tree line and the divider 1 px, the title role of docs/ui-standard.md (14 / 600), the panel dimmed');
    const pitch = await page.evaluate("(() => { const r = [...document.querySelectorAll('.agt-item[data-kind=\"agent\"]')].map((e) => e.getBoundingClientRect()); return Math.round((r[1].top - r[0].top) * 10) / 10; })()");
    assert.ok(pitch >= 27 && pitch <= 29, `the pitch of two agent rows is 28, got ${pitch}`);
    // Measures of the references (spec comparison N-74 to N-81), from the dialog's outer left or right edge, within 1.5 px.
    const m = await page.evaluate(`(() => {
      const d = document.querySelector('.agt-dialog').getBoundingClientRect();
      const L = (r) => r.left - d.left; const R = (r) => d.right - r.right;
      const row = document.querySelectorAll('.agt-row')[1]; const rr = row.getBoundingClientRect();
      const mk = row.querySelector('.agt-mark').getBoundingClientRect(); const nm = row.querySelector('.agt-name').getBoundingClientRect();
      const fig = row.querySelector('.agt-fig').getBoundingClientRect(); const ch = row.querySelector('.agt-chev svg').getBoundingClientRect();
      const main = document.querySelectorAll('.agt-row')[0]; const mm = main.querySelector('.agt-mark').getBoundingClientRect(); const mn = main.querySelector('.agt-name').getBoundingClientRect();
      const tick = parseFloat(getComputedStyle(document.querySelectorAll('.agt-item[data-kind="agent"]')[0], '::before').insetInlineStart);
      const sec = document.querySelector('.agt-section').getBoundingClientRect();
      const title = document.getElementById('agents-title').getBoundingClientRect();
      return { band: [L(rr), R(rr)], dotCentre: L(mk) + mk.width / 2, titleStart: L(nm), figEnd: R(fig), chevEnd: R(ch) + 4.65, tree: tick, mainMark: [L(mm), mm.width], mainTitle: L(mn), divider: [L(sec), R(sec)], headStart: L(title) };
    })()`);
    const near = (a, b, tol = 1.6) => Math.abs(a - b) <= tol;
    assert.ok(near(m.band[0], 6) && near(m.band[1], 6), `hover band 6 from both edges (docs/ui-standard.md: equal insets) ${JSON.stringify(m.band)}`);
    assert.ok(near(m.dotCentre, 39.5), `dot centre ${m.dotCentre}`);
    assert.ok(near(m.titleStart, 52.2), `title start ${m.titleStart}`);
    // docs/ui-standard.md: the chevron's glyph ends 12 from the right edge, as the text starts 12 from the left; the figures end before it.
    assert.ok(near(m.figEnd, 31.75, 2), `figures end ${m.figEnd} from the right`);
    assert.ok(near(m.chevEnd, 12 + 4.65, 1), `chevron right edge ${m.chevEnd}`);
    // The line stays 20 from the scroller's edge: its offset from the item takes back the scrollbar gutter kept on that side.
    assert.ok(near(m.tree, 20.0 - 5, 1.6), `tree line ${m.tree}`);
    assert.ok(near(m.mainMark[0], 13.9) && near(m.mainTitle, 32.2), `main mark ${m.mainMark} title ${m.mainTitle}`);
    assert.ok(near(m.divider[0], 12) && near(m.divider[1], 12) && near(m.headStart, 12), `divider ${m.divider} header ${m.headStart}: the standard inset of 12 on both sides`);
    const dot = await page.evaluate("(() => { const r = document.querySelectorAll('.agt-row')[1]; const m = r.querySelector('.agt-mark').getBoundingClientRect(); const n = r.querySelector('.agt-name').getBoundingClientRect(); return Math.abs((m.top + m.height / 2) - (n.top + n.height / 2)) < 1.5; })()");
    assert.equal(dot, true, 'the status dot is centred on the title');
    assert.equal(await page.evaluate("document.querySelectorAll('.agt-row')[0].querySelector('.agt-mark i') !== null && getComputedStyle(document.querySelectorAll('.agt-row')[0].querySelector('.agt-mark i')).display"), 'block', 'the main row has its three-dot mark');
    assert.equal(await count(page, '.agt-dialog .agt-dialog, .agt-scroll .agt-scroll'), 0);
    await clean(page);
    await shot(page, 'dialog-1000');
  } finally {
    await done();
  }
});

test('every state is its colour, with the word in the tooltip and the spoken name; finished rows are muted; the main mark clears its title', { skip }, async () => {
  const { page, done } = await open(plain());
  try {
    const rows = [
      ROWS[0],
      { ref: 'b1', kind: 'agent', depth: 1, label: 'x', task: 'Running one', state: 'running', ms: 5000 },
      { ref: 'b2', kind: 'agent', depth: 1, label: 'x', task: 'Finished one', state: 'done', ms: 5000, tokens: 1000 },
      { ref: 'b3', kind: 'agent', depth: 1, label: 'x', task: 'Failed one', state: 'failed', ms: 5000 },
      { ref: 'b4', kind: 'agent', depth: 1, label: 'x', task: 'Stopped one', state: 'stopped', ms: 5000 },
      { ref: 'b5', kind: 'agent', depth: 1, label: 'x', task: 'Never answered', state: 'unknown' },
      { ref: 'b6', kind: 'command', depth: 0, label: 'c', task: 'npm run old', state: 'unknown' },
    ];
    await openDialog(page, rows);
    await showFinished(page);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-row')].slice(1).map((e) => e.getAttribute('aria-label').split(', ').pop())"), ['Running', 'Finished', 'Failed', 'Stopped', 'No result', 'No result']);
    assert.deepEqual(await text(page, '.agt-subtitle'), ['1 agent running']);
    assert.deepEqual(await text(page, '.agt-section'), ['No background tasks running']);
    const fills = await page.evaluate("[...document.querySelectorAll('.agt-row .agt-mark')].slice(2).map((m) => getComputedStyle(m).backgroundColor)");
    assert.deepEqual(fills, ['rgb(30, 122, 50)', 'rgb(184, 0, 107)', 'rgb(184, 0, 107)', 'rgb(107, 107, 107)', 'rgb(107, 107, 107)'], 'done green, failed and stopped red, no result grey (docs/status-icons.md)');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.agt-row[data-ref=b1] .agt-mark i')).backgroundColor"), 'rgb(184, 90, 0)', 'running orange');
    for (const [state, rgb] of [['input', 'rgb(143, 138, 0)'], ['idle', 'rgb(106, 69, 217)']]) {
      await post(page, 'agents.rows', { rev: state === 'input' ? 2 : 3, rows: [{ ...ROWS[0], state }, ...rows.slice(1)], running: 1 });
      await page.waitFor(`document.querySelector('.agt-row .agt-mark').dataset.state === '${state}'`, { what: state });
      assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.agt-row .agt-mark')).backgroundColor"), rgb, state);
    }
    await post(page, 'agents.rows', { rev: 4, rows, running: 1 });
    await page.waitFor("document.querySelector('.agt-row .agt-mark').dataset.state === 'working'", { what: 'working again' });
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-row .agt-mark')].map((m) => m.dataset.state)"), ['working', 'running', 'done', 'failed', 'stopped', 'unknown', 'unknown']);
    assert.deepEqual(await text(page, '.agt-time'), ['', '5s', '5s', '5s', '5s', '', ''], 'an absent time is left out');
    const ink = await page.evaluate("(() => { const c = (i) => getComputedStyle(document.querySelectorAll('.agt-name')[i]).color; return [c(1) !== c(2), c(2) === c(4), c(2) === c(5)]; })()");
    assert.deepEqual(ink, [true, true, true], 'a running title is brighter than a finished, stopped or unanswered one');
    const gap = await page.evaluate("(() => { const m = document.querySelector('.agt-item[data-kind=\"main\"] .agt-mark i:last-child').getBoundingClientRect(); const n = document.querySelector('.agt-item[data-kind=\"main\"] .agt-name').getBoundingClientRect(); return Math.round((n.left - m.right) * 10) / 10; })()");
    assert.ok(gap >= 2, `the three dots of the main row clear its title by ${gap} px`);
    const left = await page.evaluate("Math.round(document.querySelector('.agt-item[data-kind=main] .agt-mark').getBoundingClientRect().left - document.querySelector('.agt-dialog').getBoundingClientRect().left)");
    assert.ok(left >= 13 && left <= 15, `the main mark starts 13.9 from the dialog edge, not on its border (${left})`);
    await shot(page, 'states-1000');
    await clean(page);
  } finally {
    await done();
  }
});

test('the empty state shows only its words; at 320 px the dialog is the panel minus 32 and cuts no figure', { skip }, async () => {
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
      const cut = [...document.querySelectorAll('.agt-fig')].filter((e) => e.scrollWidth > e.clientWidth).length;
      const names = [...document.querySelectorAll('.agt-name')].filter((e) => e.scrollWidth > e.clientWidth).length;
      return [Math.round(d.left), Math.round(d.width), document.documentElement.scrollWidth <= 320, document.getElementById('panel').getBoundingClientRect().bottom - d.bottom >= 8, s.scrollHeight > s.clientHeight, cut, names > 0];
    })()`);
    assert.deepEqual(box, [16, 288, true, true, true, 0, true], 'the panel minus 32, above the bottom edge, an inner scroll, no figure cut, the long task cut');
    await shot(page, 'dialog-320');
    await clean(page);
  } finally {
    await done();
  }
});

test('the agent detail: back arrow, mark, title, status, time, tokens and tool calls, type, model and mode; a Report section clamped to five lines with Show more and Show as written; Prompt collapsed; one row of actions: Open transcript and Stop in Claude TUI, no dead button', { skip }, async () => {
  const { page, sent, done } = await open(plain());
  try {
    await openAgent(page, { detail: { ...DETAIL, report: REPORT, reportAt: Date.now() } });
    assert.deepEqual(kinds(sent, 'agents.detail').map((m) => m.ref), ['a2']);
    assert.equal(await page.evaluate("document.querySelector('.agt-dialog').dataset.view"), 'detail');
    assert.deepEqual(await text(page, '.agt-head-detail .agt-title'), ['Check the parser']);
    assert.deepEqual(await text(page, '.agt-meta:not([hidden])'), ['Running. 1m 5s · 221.7k tokens · 14 tool calls', 'reviewer · Sonnet 5.5 · background'], 'every figure is in the header');
    assert.equal(await page.evaluate("document.querySelector('.agt-meta .sr-only').textContent"), 'Running. ', 'the word is spoken, not shown');
    assert.equal(await page.evaluate("document.querySelector('.agt-head-detail .agt-mark').title"), 'Running');
    assert.equal(await page.evaluate("document.activeElement.className.includes('agt-dialog')"), true, 'the focus rests on the dialog: no outline shows on open');
    assert.equal(await page.evaluate("document.querySelector('.agt-back').matches(':focus-visible')"), false);
    assert.equal(await page.evaluate("document.querySelector('.agt-back').getAttribute('aria-label')"), 'Back');
    assert.equal(await count(page, '.agt-head-detail .agt-mark'), 1);
    assert.equal(await page.evaluate("Math.round(document.querySelector('.agt-meta').getBoundingClientRect().left - document.querySelector('.agt-dialog').getBoundingClientRect().left)"), 12, 'the meta lines start at the left padding, under the back arrow');
    await page.waitFor("document.querySelector('.agt-report')", { what: 'the report' });
    assert.equal(await count(page, '.agt-report h1'), 1, 'Markdown is drawn');
    assert.equal(await page.evaluate("document.querySelector('.agt-report').classList.contains('clamped')"), true, 'a long report starts clamped');
    assert.deepEqual(await text(page, '.agt-sec-title'), ['Report', 'Prompt'], 'two titled sections');
    assert.deepEqual(await text(page, '.agt-sec-report .agt-sec-head .agt-link'), ['Show as written'], 'the switch sits in the Report heading row');
    assert.equal(await page.evaluate("(() => { const r = document.querySelector('.agt-report'); return r.getBoundingClientRect().height <= 5 * 21.2 + 1; })()"), true, 'five lines at 21.2');
    await click(page, '[data-act="report-more"]');
    assert.deepEqual(await text(page, '[data-act="report-more"]'), ['Show less']);
    assert.equal(await page.evaluate("document.querySelector('.agt-report').classList.contains('clamped')"), false);
    await click(page, '[data-act="raw"]');
    assert.match((await text(page, '.agt-report'))[0], /^# Findings/, 'as written: the Markdown source');
    assert.equal(await count(page, '.agt-report h1'), 0);
    assert.deepEqual(await text(page, '.agt-prompt-toggle'), ['Prompt']);
    assert.deepEqual(await page.evaluate("[document.querySelector('.agt-prompt').hidden, document.querySelector('.agt-prompt-toggle').getAttribute('aria-expanded'), document.querySelector('.agt-prompt-toggle').getAttribute('aria-controls')]"), [true, 'false', 'agt-prompt-text'], 'Prompt starts folded');
    // The disclosure opens in place: the same button keeps the focus, nothing is rebuilt.
    await page.evaluate("(() => { const b = document.querySelector('.agt-prompt-toggle'); b.dataset.same = '1'; b.focus(); b.click(); return true; })()");
    assert.deepEqual(await page.evaluate("[document.activeElement.dataset.same, document.activeElement.getAttribute('aria-expanded'), document.querySelector('.agt-prompt').hidden]"), ['1', 'true', false]);
    assert.deepEqual(await text(page, '.agt-prompt'), ['Review <b>the</b> parser'], 'the prompt is text, never markup');
    assert.deepEqual(await page.evaluate("(() => { const p = getComputedStyle(document.querySelector('.agt-prompt')); return [p.overflowY, p.borderTopStyle, p.whiteSpace]; })()"), ['visible', 'none', 'pre-wrap'], 'no field and no scroll of its own: it reads like the chat');
    assert.deepEqual(await page.evaluate(`(() => { const d = document.querySelector('.agt-dialog').getBoundingClientRect(); return ['.agt-meta', '.agt-sec-report', '.agt-prompt', '.agt-actions'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left - d.left), Math.round(d.right - r.right)]; }); })()`),
      [[12, 12], [12, 12], [12, 12], [12, 12]], 'one inset of 12 on both sides for every block');
    assert.equal(await count(page, '.agt-call, .agt-calls'), 0, 'the calls themselves are in the trace view; their count is in the header');
    assert.equal(await count(page, '.agt-dialog [aria-disabled="true"], .agt-dialog button[disabled]'), 0, 'no dead button');
    assert.deepEqual(await page.evaluate("(() => { const b = document.querySelector('.agt-terminal'); const tip = document.getElementById(b.getAttribute('aria-describedby')); return [b.hidden, b.textContent, b.title, tip.textContent]; })()"),
      [false, 'Stop in Claude TUI', 'Opens the session in Claude TUI. Stopping one agent from here is not available yet', 'Opens the session in Claude TUI. Stopping one agent from here is not available yet'], 'the way to stop it, explained in its tooltip and to a screen reader');
    await click(page, '[data-act="terminal"]');
    await page.frames();
    assert.equal(sent.filter((m) => /stop/.test(m.type)).length, 0);
    assert.equal(sent.filter((m) => m.type === 'composer.terminal').length, 1);
    assert.deepEqual(await page.evaluate("(() => { const f = document.querySelector('.agt-footer'); const b = document.querySelector('.agt-action'); const s = document.querySelector('.agt-terminal'); return [f.hidden, b.textContent, Math.round(b.getBoundingClientRect().height), Math.round(s.getBoundingClientRect().top - b.getBoundingClientRect().top)]; })()"), [false, 'Open transcript', 26, 0], 'one row of actions');
    await shot(page, 'detail-agent');
    // Back returns to the list with the focus on the row.
    await click(page, '.agt-back');
    assert.equal(await page.evaluate("document.querySelector('.agt-dialog').dataset.view"), 'list');
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a2');
    await clean(page);
  } finally {
    await done();
  }
});

test('a detail field the data lacks is left out with its dot: no model, no mode, no tokens, no report', { skip }, async () => {
  const { page, done } = await open(plain());
  try {
    await openAgent(page, { index: 3, detail: { ref: 'a4', prompt: null, report: null, agentType: 'explorer', total: 0, canOpen: false, canStop: false } });
    assert.deepEqual(await text(page, '.agt-meta:not([hidden])'), ['Finished. 12s · 4.2k tokens · 1 tool call', 'explorer']);
    assert.deepEqual(await text(page, '.agt-report-state'), ['Ended without a report'], 'a finished agent says it ended without one');
    assert.equal(await page.evaluate("document.querySelector('.agt-footer').hidden"), true, 'nothing to open without a file, and nothing to stop once finished');
    await click(page, '.agt-prompt-toggle');
    assert.deepEqual(await text(page, '.agt-prompt'), ['The prompt is not available']);
    assert.equal(await page.evaluate("document.querySelector('.agt-terminal').hidden"), true, 'a finished agent has no Stop');
    await click(page, '.agt-back');
    await click(page, '.agt-row', 1);
    await post(page, 'agents.detail', { ...DETAIL, model: undefined, mode: undefined });
    await page.waitFor("document.querySelector('.agt-meta:nth-of-type(2)')", { what: 'the detail' });
    assert.deepEqual(await text(page, '.agt-meta:not([hidden])'), ['Running. 1m 5s · 221.7k tokens · 14 tool calls', 'reviewer'], 'no model and no mode: no dots');
    assert.deepEqual(await text(page, '.agt-report-state'), ['Still working. The report appears here when it ends'], 'a running agent says the report is still to come');
    await clean(page);
  } finally {
    await done();
  }
});

test('a background command: the title is the command, then the shell icon and the time, an Output box 384 high kept at its end and as wide as the view, "No output yet", Stop in Claude TUI with its reason', { skip }, async () => {
  const { page, sent, done } = await open(plain());
  try {
    await openAgent(page, { index: 4, detail: undefined });
    assert.deepEqual(kinds(sent, 'agents.output').map((m) => [m.ref, m.bytes]), [['a5', undefined]]);
    assert.deepEqual(await text(page, '.agt-head-detail .agt-title'), ['npm run build']);
    assert.deepEqual(await text(page, '.agt-meta:not([hidden])'), ['Running. 3s']);
    assert.equal(await count(page, '.agt-meta .agt-kind svg'), 1, 'the shell icon, no word');
    await post(page, 'agents.outputText', { ref: 'a5', state: 'none', text: '', bytes: 0, size: 0, more: false });
    await page.waitFor("document.querySelector('.agt-output-status')", { what: 'the empty output' });
    assert.deepEqual(await text(page, '.agt-output-status'), ['No output yet']);
    assert.equal(await page.evaluate("(() => { const b = document.querySelector('.agt-output-box'); const s = document.querySelector('.agt-output-status'); return s.getBoundingClientRect().top - b.getBoundingClientRect().top < 20; })()"), true, 'at the top left of the box');
    assert.deepEqual(await page.evaluate("(() => { const d = document.querySelector('.agt-dialog').getBoundingClientRect(); const b = document.querySelector('.agt-output-box').getBoundingClientRect(); return [Math.round(b.left - d.left), Math.round(d.right - b.right)]; })()"), [12, 12], 'the box spans the view on the standard inset of 12');
    assert.deepEqual(await page.evaluate("(() => { const b = document.querySelector('.agt-output-box'); return [getComputedStyle(b, '::-webkit-scrollbar').width, getComputedStyle(b, '::-webkit-scrollbar-thumb').borderTopLeftRadius]; })()"), ['5px', '3px'], 'its scrollbar is the thin themed one of the UI standard');
    assert.equal(await count(page, '.agt-output-head [data-act="output-refresh"]'), 1, 'Refresh is in the header row');
    assert.equal(await count(page, '.agt-view-detail .agt-terminal, .agt-view-detail .agt-btn'), 0, 'the actions are in the footer row, not the body');
    assert.equal(await page.evaluate("Math.round(document.querySelector('.agt-output-box').getBoundingClientRect().height)"), 384);
    assert.deepEqual(await text(page, '[data-act="output-toggle"]'), ['Output']);
    await post(page, 'agents.outputText', { ref: 'a5', state: 'ok', text: 'step 1\n<img src=x onerror="window.__pwned=2">\n', bytes: 100, size: 400, more: true });
    await page.waitFor("document.querySelector('.agt-output')", { what: 'the output' });
    assert.equal(await count(page, '.agt-output img'), 0, 'output is text, never markup');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.agt-output-box')).flexDirection"), 'column-reverse', 'with output the end stays in view with CSS alone');
    await page.evaluate("document.querySelector('.agt-output').dataset.same = '1', true");
    await post(page, 'agents.outputText', { ref: 'a5', state: 'ok', text: 'step 1\nstep 2\n', bytes: 100, size: 410, more: true });
    await page.waitFor("document.querySelector('.agt-output').textContent.includes('step 2')", { what: 'the new output' });
    assert.equal(await page.evaluate("document.querySelector('.agt-output').dataset.same"), '1', 'the same node: a live output is patched, not rebuilt');
    await click(page, '[data-act="output-earlier"]');
    await click(page, '[data-act="output-refresh"]');
    await page.frames();
    assert.deepEqual(kinds(sent, 'agents.output').slice(1).map((m) => m.bytes), [400, 100]);
    assert.deepEqual(await page.evaluate("[document.querySelector('.agt-terminal').hidden, document.querySelector('.agt-action').hidden, document.querySelector('.agt-terminal').getAttribute('aria-disabled')]"), [false, true, null], 'only Stop in Claude TUI, and it works');
    assert.deepEqual(await text(page, '#agt-stop-tip'), ['Opens the session in Claude TUI. Stopping one background task from here is not available yet']);
    await post(page, 'agents.outputText', { ref: 'a5', state: 'gone', text: '', bytes: 0, size: 0, more: false });
    await page.waitFor("document.querySelector('.agt-output-status')?.textContent === 'The output file is not available'", { what: 'the gone state' });
    await click(page, '[data-act="output-toggle"]');
    assert.equal(await count(page, '.agt-output-box'), 0, 'Output folds');
    await shot(page, 'detail-shell');
    await clean(page);
  } finally {
    await done();
  }
});

test('the main agent detail: the session name, state, model and tokens in context, and a summary of its agents', { skip }, async () => {
  const { page, done } = await open(plain());
  try {
    await openAgent(page, { index: 0, detail: undefined });
    assert.deepEqual(await text(page, '.agt-head-detail .agt-title'), ['Session']);
    assert.deepEqual(await text(page, '.agt-meta:not([hidden])'), ['Working. Opus 4 · 90k tokens in context']);
    assert.deepEqual(await text(page, '.agt-subhead'), ['3 agents']);
    assert.deepEqual(await text(page, '.agt-summary'), ['1 finished', '2 running']);
    assert.equal(await page.evaluate("document.querySelector('.agt-footer').hidden"), true);
    await clean(page);
  } finally {
    await done();
  }
});

/** One tool row as the host's `toolRows` makes it. */
const toolRow = (n, extra = {}) => ({ id: `toolu_${n}`, kind: 'run', state: 'done', desc: `step ${n}`, ri: n, body: { t: 'cmd', cmd: `echo ${n}`, cmdCut: false, out: `${n}\n`, outCut: false, lines: 1 }, lines: 1, ...extra });

test('Open transcript widens the dialog to the trace view: the prompt clamped to three lines, the agent\'s tool rows drawn by the transcript renderer, the report and its time; Open in editor; earlier calls; back', { skip }, async () => {
  const { page, sent, done } = await open(plain(), { width: 1600, height: 900 });
  try {
    await openAgent(page, { detail: { ...DETAIL, prompt: 'Line one\nLine two\nLine three\nLine four\nLine five\nLine six', report: 'The final **report**.', reportAt: Date.parse('2026-12-22T09:30:00Z') } });
    await click(page, '.agt-action');
    await page.waitFor("document.querySelector('.agt-dialog').dataset.view === 'trace'", { what: 'the trace view' });
    assert.deepEqual(kinds(sent, 'agents.trace').map((m) => [m.ref, m.before]), [['a2', undefined]]);
    assert.deepEqual(await text(page, '.agt-view-trace > p'), ['Reading the agent transcript']);
    await post(page, 'agents.traceRows', { ref: 'a2', state: 'ok', total: 14, from: 12, rows: [toolRow(0), toolRow(1, { state: 'failed' })] });
    await page.waitFor("document.querySelector('.agt-trace .row')", { what: 'the tool rows' });
    assert.equal(await page.evaluate("Math.round(document.querySelector('.agt-dialog').getBoundingClientRect().width)"), 1000, 'the trace view is 1000 wide');
    assert.equal(await page.evaluate("document.querySelector('.agt-trace-prompt').classList.contains('clamped')"), true);
    assert.deepEqual(await text(page, '.agt-trace-prompt .agt-toggle'), ['Show more']);
    await click(page, '.agt-trace-prompt .agt-toggle');
    assert.equal(await page.evaluate("document.querySelector('.agt-trace-prompt').classList.contains('clamped')"), false);
    assert.equal(await count(page, '.agt-trace .row'), 2, 'one row per call, drawn by the transcript renderer');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-trace .row')].map((r) => r.dataset.state)"), ['done', 'failed']);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.agt-trace .group-head')).display"), 'none', 'the group header is not drawn: the rows are the agent\'s own');
    assert.deepEqual(await text(page, '.agt-trace .row .desc'), ['step 0', 'step 1']);
    await click(page, '.agt-trace .row .chev');
    await page.waitFor("document.querySelector('.agt-trace .cmd-line')", { what: 'the command box' });
    assert.match((await text(page, '.agt-trace .cmd-line'))[0], /^\$\s*echo 0/);
    assert.deepEqual(await text(page, '.agt-trace-report .md'), ['The final report.']);
    assert.equal(await count(page, '.agt-trace-time'), 1);
    assert.deepEqual(await text(page, '[data-act="trace-earlier"]'), ['Show 12 earlier tool calls']);
    await click(page, '[data-act="trace-earlier"]');
    await page.frames();
    assert.deepEqual(kinds(sent, 'agents.trace').slice(1).map((m) => m.before), [12]);
    await post(page, 'agents.traceRows', { ref: 'a2', state: 'ok', total: 14, from: 0, rows: Array.from({ length: 12 }, (_, i) => toolRow(i + 100)) });
    await page.waitFor("document.querySelectorAll('.agt-trace .row').length === 14", { what: 'the earlier rows before the held ones' });
    assert.equal(await count(page, '[data-act="trace-earlier"]'), 0);
    assert.equal(await page.evaluate("document.querySelector('.agt-action').textContent"), 'Open in editor');
    await click(page, '.agt-action');
    await page.frames();
    assert.deepEqual(kinds(sent, 'agents.transcript').map((m) => m.ref), ['a2']);
    await shot(page, 'trace-1600');
    await click(page, '.agt-back');
    assert.equal(await page.evaluate("document.querySelector('.agt-dialog').dataset.view"), 'detail');
    assert.equal(await page.evaluate("Math.round(document.querySelector('.agt-dialog').getBoundingClientRect().width)"), 560);
    await clean(page);
  } finally {
    await done();
  }
});

test('modal: the rest of the panel is inert, Tab wraps inside, Esc closes from anywhere, a click on the backdrop closes but one inside does not; focus returns to the opener', { skip }, async () => {
  const { page, sent, done } = await open(plain());
  try {
    await page.evaluate("document.getElementById('history').focus(), true");
    await openDialog(page);
    assert.equal(await page.evaluate("[...document.getElementById('panel').children].filter((c) => !c.classList.contains('agt-layer')).every((c) => c.inert)"), true, 'every other region of the panel is inert');
    await page.evaluate("document.getElementById('history').focus(), true");
    assert.notEqual(await page.evaluate('document.activeElement.id'), 'history', 'the header cannot take the focus');
    const tab = (shift) => page.evaluate(`document.querySelector('.agt-dialog').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: ${shift}, bubbles: true, cancelable: true })), true`);
    // The stops of the list are the close cross, the one row with the roving tab stop, then the toggles of the finished groups.
    await page.evaluate("[...document.querySelectorAll('.agt-done-toggle')].pop().focus(), true");
    await tab(false);
    assert.equal(await page.evaluate("document.activeElement.className.includes('agt-close')"), true, 'forward from the last stop wraps to the close cross');
    await tab(true);
    assert.equal(await page.evaluate('document.activeElement.dataset.group'), 'tasks', 'backward from the first stop wraps to the last');
    await click(page, '.agt-row', 1);
    assert.equal(await page.evaluate("document.querySelector('.agt-layer').hidden"), false, 'a click inside does not close');
    await page.evaluate("(() => { const l = document.querySelector('.agt-layer'); l.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); l.click(); })(), true");
    assert.equal(await page.evaluate("document.querySelector('.agt-layer').hidden"), true);
    assert.equal(await page.evaluate('document.activeElement.id'), 'history', 'the focus is back where it was');
    assert.equal(await page.evaluate("[...document.getElementById('panel').children].some((c) => c.inert)"), false, 'nothing stays inert');
    assert.deepEqual(kinds(sent, 'agents.open').map((m) => m.open), [true, false]);
    await openDialog(page);
    assert.equal(await page.evaluate("document.querySelector('.agt-dialog').dataset.view"), 'list', 'it opens on the list again');
    await page.evaluate("document.body.focus(), document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })), true");
    assert.equal(await page.evaluate("document.querySelector('.agt-layer').hidden"), true);
    await openDialog(page);
    await click(page, '.agt-close');
    assert.equal(await page.evaluate("document.querySelector('.agt-layer').hidden"), true);
    assert.deepEqual(kinds(sent, 'agents.open').map((m) => m.open), [true, false, true, false, true, false]);
  } finally {
    await done();
  }
});

test('keyboard: arrows, Home and End move between rows with one tab stop; Enter chooses a row', { skip }, async () => {
  const { page, done } = await open(plain());
  try {
    await openDialog(page);
    await showFinished(page);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.agt-row')].map((e) => e.tabIndex)"), [0, -1, -1, -1, -1, -1], 'roving tab stop');
    await key(page, '.agt-row', 'ArrowDown');
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a2');
    await key(page, '.agt-row[data-ref="a2"]', 'End');
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a6');
    await key(page, '.agt-row[data-ref="a6"]', 'ArrowDown');
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a6', 'no wrap past the end');
    await key(page, '.agt-row[data-ref="a6"]', 'Home');
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a1');
    assert.equal(await page.evaluate("document.querySelector('.agt-dialog').dataset.view"), 'list', 'moving does not choose');
  } finally {
    await done();
  }
});

test('live: a second-by-second update patches the same nodes, keeps the focus, counts the elapsed time in the list and in a detail header, announces a finished row, and a vanished row returns to the list', { skip }, async () => {
  const { page, done } = await open(plain());
  try {
    await openDialog(page);
    await showFinished(page);
    await page.evaluate("[...document.querySelectorAll('.agt-row')].forEach((e, i) => { e.dataset.tag = String(i); }), true");
    await page.evaluate("document.querySelector('.agt-row[data-ref=\"a4\"]').focus(), true");
    const before = (await text(page, '.agt-time'))[1];
    await page.waitFor(`document.querySelectorAll('.agt-time')[1].textContent !== ${JSON.stringify(before)}`, { what: 'the clock counting', timeout: 4000 });
    const next = [ROWS[0], { ...ROWS[2], ref: 'a7', label: 'newcomer', task: 'fresh', depth: 1 }, ROWS[2], { ...ROWS[1], state: 'done', tokens: 230000 }, ...ROWS.slice(3)];
    await post(page, 'agents.rows', { rev: 2, rows: next, running: runningOf(next) });
    await page.waitFor("document.querySelector('.agt-row[data-ref=\"a2\"]').dataset.state === 'done'", { what: 'the update' });
    assert.deepEqual(await text(page, '.agt-name').then((n) => n.slice(0, 4)), ['Session', 'fresh', '<img src=x onerror="window.__pwned=1">', 'Check the parser'], 'the finished one moved to its group');
    assert.deepEqual(await page.evaluate("['a1', 'a2', 'a4'].map((r) => document.querySelector('.agt-row[data-ref=\"' + r + '\"]').dataset.tag)"), ['0', '1', '3'], 'the same nodes, patched');
    assert.equal(await page.evaluate('document.activeElement.dataset.ref'), 'a4', 'the focus stays on the row it was on');
    assert.equal(await page.evaluate("document.querySelector('.agt-dialog > .sr-only[role=status]').textContent"), 'Check the parser finished');
    // A detail header counts the clock too, and a row that vanishes returns to the list.
    await click(page, '.agt-row[data-ref="a7"]');
    const meta = (await text(page, '.agt-meta:not([hidden])'))[0];
    await page.waitFor(`document.querySelector('.agt-meta').textContent !== ${JSON.stringify(meta)}`, { what: 'the header clock', timeout: 4000 });
    await post(page, 'agents.rows', { rev: 3, rows: [ROWS[0]], running: 0 });
    await page.waitFor("document.querySelector('.agt-dialog').dataset.view === 'list' && document.querySelectorAll('.agt-row').length === 0", { what: 'the empty list' });
    await clean(page);
  } finally {
    await done();
  }
});

test('live detail: a running agent says it is still working; a new tool call moves the header count and reads the detail again without rebuilding the body; as it ends Stop in Claude TUI leaves and the report takes the working line\'s place', { skip }, async () => {
  const { page, sent, done } = await open(plain());
  try {
    await openAgent(page);
    await page.waitFor("document.querySelector('.agt-report-state')", { what: 'the working line' });
    assert.deepEqual(await text(page, '.agt-report-state'), ['Still working. The report appears here when it ends']);
    assert.equal(await page.evaluate("document.querySelector('.agt-terminal').hidden"), false);
    await click(page, '.agt-prompt-toggle');
    await page.evaluate("(() => { document.querySelector('.agt-sec-report').dataset.same = '1'; document.querySelector('.agt-prompt-toggle').focus(); return true; })()");
    const more = ROWS.map((r) => (r.ref === 'a2' ? { ...r, tools: 15 } : r));
    await post(page, 'agents.rows', { rev: 2, rows: more, running: runningOf(more) });
    await page.waitFor("document.querySelector('.agt-meta').textContent.includes('15 tool calls')", { what: 'the live count' });
    assert.equal(kinds(sent, 'agents.detail').length, 2, 'read again on a new tool call');
    await post(page, 'agents.detail', { ...DETAIL, total: 15 });
    await page.frames();
    assert.deepEqual(await page.evaluate("[document.querySelector('.agt-sec-report').dataset.same, document.activeElement.className, document.querySelector('.agt-prompt').hidden]"), ['1', 'agt-toggle agt-prompt-toggle', false], 'not rebuilt: the focus and the open prompt stay');
    const ended = more.map((r) => (r.ref === 'a2' ? { ...r, state: 'done' } : r));
    await post(page, 'agents.rows', { rev: 3, rows: ended, running: runningOf(ended) });
    await page.waitFor("document.querySelector('.agt-terminal').hidden", { what: 'Stop in Claude TUI leaving' });
    assert.equal(kinds(sent, 'agents.detail').length, 3, 'read once more as it ends');
    assert.deepEqual(await text(page, '.agt-report-state'), ['Still working. The report appears here when it ends'], 'nothing claims a missing report before the answer is in');
    assert.deepEqual(await page.evaluate("[document.querySelector('.agt-footer').hidden, document.querySelector('.agt-action').hidden]"), [false, false], 'Open transcript stays');
    await post(page, 'agents.detail', { ...DETAIL, total: 15, report: 'All **done**.' });
    await page.waitFor("document.querySelector('.agt-report strong')", { what: 'the report' });
    assert.equal(await count(page, '.agt-report-state'), 0);
    assert.deepEqual(await page.evaluate("[document.querySelector('.agt-prompt').hidden, document.activeElement.className]"), [false, 'agt-toggle agt-prompt-toggle'], 'the open prompt stays open and keeps the focus');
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
    assert.equal(await count(page, '.agt-row'), 501, 'the main agent and every running one; 1,000 finished rows are not built');
    assert.equal(await page.evaluate("document.querySelector('.agt-more').hidden"), true);
    await showFinished(page);
    assert.equal(await count(page, '.agt-row'), 701, 'a page of 200 finished rows');
    assert.deepEqual(await text(page, '.agt-more'), ['Show earlier agents']);
    await click(page, '.agt-more');
    assert.equal(await count(page, '.agt-row'), 901);
    await page.evaluate("document.querySelector('.agt-row').dataset.tag = 'kept', true");
    const changed = rows.map((r, i) => (i === 5 ? { ...r, task: 'changed task' } : r));
    await post(page, 'agents.rows', { rev: 2, rows: changed, running: runningOf(changed) });
    await page.waitFor("[...document.querySelectorAll('.agt-name')].some((e) => e.textContent === 'changed task')", { what: 'the update' });
    assert.equal(await page.evaluate("document.querySelector('.agt-row').dataset.tag"), 'kept');
    const ms = await page.evaluate(`(() => { const t0 = performance.now(); window.postMessage({ v: ${protocol.PROTOCOL_VERSION}, type: 'agents.rows', rev: 3, rows: ${JSON.stringify(changed)}, running: 500 }, '*'); return new Promise((r) => setTimeout(() => r(performance.now() - t0), 0)); })()`);
    assert.ok(ms < 500, `an update of a large list took ${Math.round(ms)} ms`);
    await clean(page);
  } finally {
    await done();
  }
});

test('the tasks chip opens the dialog scrolled to the Background tasks section; the agents chip opens it at the top', { skip }, async () => {
  const { page, done } = await open(plain(), { height: 600 });
  try {
    const rows = [ROWS[0], ...Array.from({ length: 30 }, (_, i) => ({ ref: `d${i}`, kind: 'agent', depth: 1, label: 'w', task: `agent ${i}`, state: 'done', ms: 1000 })), ...ROWS.filter((r) => r.kind === 'command')];
    await post(page, 'agents.show', { section: 'tasks' });
    await page.waitFor("document.querySelector('.agt-layer') && !document.querySelector('.agt-layer').hidden", { what: 'the dialog' });
    await post(page, 'agents.rows', { rev: 1, rows, running: 1 });
    await page.waitFor("document.querySelectorAll('.agt-row').length === 2", { what: 'the rows' });
    await showFinished(page);
    await key(page, '.agt-dialog', 'Escape');
    await post(page, 'agents.show', { section: 'tasks' });
    await page.waitFor("!document.querySelector('.agt-layer').hidden", { what: 'the dialog with the finished rows' });
    await post(page, 'agents.rows', { rev: 2, rows, running: 1 });
    const place = () => page.evaluate("(() => { const s = document.querySelector('.agt-scroll').getBoundingClientRect(); const h = document.querySelector('.agt-section').getBoundingClientRect(); return [Math.round(h.top - s.top), document.querySelector('.agt-scroll').scrollTop > 0, Math.round(document.querySelector('.agt-scroll').scrollHeight), Math.round(s.height), document.querySelectorAll('.agt-list')[1].children.length]; })()");
    const [offset, scrolled, sh, ch, n] = await place();
    assert.ok(scrolled && offset >= 0 && offset < ch && n === 30 && sh > ch, `the Background tasks heading is scrolled into view (${offset} of ${ch}; the list is ${sh} tall)`);
    await key(page, '.agt-dialog', 'Escape');
    await post(page, 'agents.show', {});
    await page.waitFor("!document.querySelector('.agt-layer').hidden", { what: 'the dialog again' });
    assert.equal(await page.evaluate("document.querySelector('.agt-scroll').scrollTop"), 0, 'the agents chip opens at the top');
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

test('at 320, 600 and 900 px every row is one line: nothing overflows the dialog and a long title ends in an ellipsis', { skip }, async () => {
  const rows = [
    { ...ROWS[0], state: 'input' },
    ...['running', 'running', 'done', 'failed', 'stopped', 'unknown'].map((state, i) => ({ ref: `e${i}`, kind: 'agent', depth: i === 1 ? 2 : 1, label: 'w', task: `Security round ${i} on the unreviewed code of the whole release line`, state, tokens: 221700, ms: 754000 })),
    ...['running', 'failed', 'done'].map((state, i) => ({ ref: `f${i}`, kind: 'command', depth: 0, label: i ? 'Restart the agent watchdog in the background' : '"/usr/bin/python3" "/home/user/.tools/agent_watch.py" wait --session 0b3f1c52', task: '"/usr/bin/python3" agent_watch.py wait', state, ms: 61000, ...(state === 'failed' ? { exit: 3 } : {}) })),
  ];
  for (const width of [320, 600, 900]) {
    const { page, done } = await open(plain(), { width, height: 640 });
    try {
      // The screenshots are judged in the dark theme, the owner's.
      await page.evaluate("document.body.classList.replace('vscode-light', 'vscode-dark'), true");
      await openDialog(page, rows);
      await shot(page, `agents-folded-${width}`);
      await showFinished(page);
      const found = await page.evaluate(`(() => {
        const d = document.querySelector('.agt-dialog').getBoundingClientRect();
        const list = [...document.querySelectorAll('.agt-row')];
        return [[...new Set(list.map((r) => Math.round(r.getBoundingClientRect().height)))], list.filter((r) => r.getBoundingClientRect().right > d.right || r.scrollWidth > r.clientWidth).length,
          [...document.querySelectorAll('.agt-name')].filter((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow !== 'ellipsis').length];
      })()`);
      assert.deepEqual(found, [[28], 0, 0], `${width} px`);
      assert.equal(await page.evaluate("document.querySelector('.agt-row[data-ref=f1]').title.endsWith('Failed · exit code 3')"), true);
      await shot(page, `agents-open-${width}`);
      await clean(page);
    } finally {
      await done();
    }
  }
});

test('the dialog is a modal centred both ways, at most 560 wide and 70 % of the panel high; the header stays and the list scrolls, also in a short panel', { skip }, async () => {
  const rows = [ROWS[0], ...Array.from({ length: 40 }, (_, i) => ({ ref: `g${i}`, kind: 'agent', depth: 1, label: 'w', task: `agent ${i}`, state: i < 30 ? 'running' : 'done', ms: 1000 }))];
  for (const [width, height, wide] of [[320, 640, 288], [600, 640, 560], [900, 640, 560], [600, 300, 560]]) {
    const { page, done } = await open(plain(), { width, height });
    try {
      await page.evaluate("document.body.classList.replace('vscode-light', 'vscode-dark'), true");
      await openDialog(page, rows);
      await showFinished(page);
      const measure = () => page.evaluate(`(() => { const d = document.querySelector('.agt-dialog').getBoundingClientRect(); const p = document.querySelector('.agt-layer').getBoundingClientRect(); const s = document.querySelector('.agt-scroll'); const h = document.querySelector('.agt-head-list').getBoundingClientRect();
        return { width: Math.round(d.width), dx: Math.abs((d.left + d.width / 2) - (p.left + p.width / 2)), dy: Math.abs((d.top + d.height / 2) - (p.top + p.height / 2)), share: d.height / p.height, scrolls: s.scrollHeight > s.clientHeight, head: Math.round(h.top - d.top), inside: d.top >= p.top && d.bottom <= p.bottom }; })()`);
      const before = await measure();
      assert.equal(before.width, wide, `${width}x${height}: width`);
      assert.ok(before.dx < 1 && before.dy < 1, `${width}x${height}: centred ${before.dx} ${before.dy}`);
      assert.ok(before.share <= 0.701 && before.share > 0.69, `${width}x${height}: 70 % of the panel at most (${before.share})`);
      assert.deepEqual([before.scrolls, before.inside], [true, true]);
      await page.evaluate("document.querySelector('.agt-scroll').scrollTop = 9999, true");
      assert.equal((await measure()).head, before.head, 'the header stays while the list scrolls');
      await page.evaluate("document.querySelector('.agt-scroll').scrollTop = 0, true");
      await shot(page, `modal-${width}x${height}`);
      await post(page, 'agents.rows', { rev: 2, rows: rows.slice(0, 3), running: 2 });
      await page.waitFor("document.querySelectorAll('.agt-row').length === 3", { what: 'a short list' });
      const short = await measure();
      assert.ok(short.dy < 1 && !(short.share > 0.7), `${width}x${height}: a short list stays centred`);
      await shot(page, `modal-short-${width}x${height}`);
      await clean(page);
    } finally {
      await done();
    }
  }
});

test('a very large report is drawn in parts near the view, never in one go, and its end is reached by scrolling (detail and trace view)', { skip }, async () => {
  const PARAGRAPHS = 12000;
  const report = Array.from({ length: PARAGRAPHS }, (_, i) => `Paragraph ${i} of the report with **bold** and \`code\` text to draw.`).join('\n\n');
  assert.ok(report.length > 800000);
  const { page, done } = await open(plain());
  const drawn = (view) => count(page, `${view} .agt-report p`);
  const toEnd = () => page.evaluate("(() => { let n = document.querySelector('.agt-report'); while (n && !(n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY))) n = n.parentElement; n.scrollTop = n.scrollHeight; return true; })()");
  try {
    await openAgent(page, { detail: { ...DETAIL, report, reportAt: Date.now() } });
    await page.waitFor("document.querySelector('.agt-report p')", { what: 'the report' });
    assert.ok(await drawn('.agt-view-detail') < PARAGRAPHS / 4, `only the parts near the view are drawn, got ${await drawn('.agt-view-detail')}`);
    await click(page, '[data-act="report-more"]');
    await toEnd();
    await page.waitFor(`document.querySelector('.agt-report').textContent.includes('Paragraph ${PARAGRAPHS - 1} of')`, { what: 'the end of the report' });
    await toEnd();
    assert.ok(await drawn('.agt-view-detail') < PARAGRAPHS, 'the parts never scrolled to stay undrawn');
    await click(page, '.agt-footer button');
    await page.waitFor("document.querySelector('.agt-trace-report p')", { what: 'the report in the trace view' });
    assert.ok(await count(page, '.agt-trace-report p') < PARAGRAPHS / 4, 'the trace view draws it in parts too');
    await clean(page);
  } finally {
    await done();
  }
});

test('in Focus view a row of the agent trace that is open by default (an edit, a failure) starts closed, and opens on a click', { skip }, async () => {
  const { page, done } = await open(plain(), { width: 1600, height: 900 });
  try {
    await page.evaluate("(document.body.dataset.focus = 'true', window.familiarTranscript.setFocus(true), true)");
    await openAgent(page, { detail: DETAIL });
    await click(page, '.agt-action');
    await page.waitFor("document.querySelector('.agt-dialog').dataset.view === 'trace'", { what: 'the trace view' });
    await post(page, 'agents.traceRows', { ref: 'a2', state: 'ok', total: 1, from: 0, rows: [toolRow(0, { open: true })] });
    await page.waitFor("document.querySelector('.agt-trace .chev')", { what: 'the tool row' });
    const isOpen = () => page.evaluate("document.querySelector('.agt-trace .chev').getAttribute('aria-expanded')");
    assert.equal(await isOpen(), 'false');
    await click(page, '.agt-trace .row .chev');
    await page.frames();
    assert.equal(await isOpen(), 'true');
  } finally {
    await done();
  }
});

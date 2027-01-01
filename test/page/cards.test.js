'use strict';
// The approval, question and plan cards, the collapsed lines and the "Needs you" bar in a real browser (contract FC-CRD-01, 07, 09 to 11;
// layout rows LC-065 to 067, 175 to 180): the built page with the card and composer files, cards played in by the host's own messages.
// Skipped, with the reason, when no Chrome or Chromium is found. When FAMILIAR_SHOTS_DIR names a folder, one screenshot per card state is
// written there (design review); nothing is written otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { buildHtml } = require('../../src/core/panel-html');
const browser = require('./browser');
const cardModel = require('../../src/core/card-model');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

const DARK = {
  '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-panel-border': '#2b2b2b', '--vscode-editorWidget-background': '#202122',
  '--vscode-editorWidget-border': '#454545', '--vscode-icon-foreground': '#cccccc', '--vscode-focusBorder': '#0078d4', '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-textCodeBlock-background': '#2b2b2b', '--vscode-badge-background': '#616161', '--vscode-badge-foreground': '#ffffff', '--vscode-list-hoverBackground': '#2a2d2e',
  '--vscode-button-background': '#0078d4', '--vscode-button-foreground': '#ffffff', '--vscode-button-hoverBackground': '#026ec1', '--vscode-button-secondaryBackground': '#3a3d41',
  '--vscode-editorWarning-foreground': '#cca700', '--vscode-errorForeground': '#f85149', '--vscode-input-background': '#313131', '--vscode-input-foreground': '#cccccc',
  '--vscode-gitDecoration-addedResourceForeground': '#81b88b', '--vscode-gitDecoration-deletedResourceForeground': '#c74e39',
  '--vscode-diffEditor-insertedLineBackground': '#9bb95533', '--vscode-diffEditor-removedLineBackground': '#ff000033', '--vscode-scrollbarSlider-background': '#79797966', '--vscode-scrollbarSlider-hoverBackground': '#646464b3',
  '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace', '--vscode-textLink-foreground': '#4daafc',
};

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  const nonce = 'abcdef0123456789abcdef0123456789';
  let origin;
  const http1 = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') {
      const m = (name) => `${origin}/media/panel/${name}`;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(buildHtml({
        cspSource: origin, nonce, title: 'Session', scriptUri: m('panel.js'), styleUri: m('panel.css'), historyUri: m('history.js'), csp: { 'img-src': ['data:'] },
        cardUris: { logic: m('card-logic.js'), script: m('cards.js'), style: m('cards.css') },
        composerUris: { logic: m('composer-logic.js'), script: m('composer.js'), style: m('composer.css') },
        transcript: { scriptUri: `${origin}/dist/webview/transcript.js`, styleUri: m('transcript.css'), assetBase: `${origin}/dist/webview` },
      }));
      return;
    }
    const hit = /^\/(media\/panel|dist\/webview)\/([A-Za-z0-9_./-]+)$/.exec(url.pathname);
    const file = hit && path.join(browser.REPO, hit[1], hit[2]);
    if (!file || hit[2].includes('..') || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': { '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => http1.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${http1.address().port}`;
  server = { origin, close: () => new Promise((done) => { http1.closeAllConnections?.(); http1.close(done); }) };
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const ID = (n) => `17660000000000000${String(n).padStart(3, '0')}-${n}`;
const OPTIONS = [{ key: 'once', label: 'Allow once' }, { key: 'session', label: 'Allow and edit freely for this session' }, { key: 'no', label: 'Deny' }, { key: 'tell', label: 'Deny and say what to do instead…' }];
const CARDS = {
  edit: { id: ID(1), kind: 'permission', toolName: 'Edit', state: 'pending', t: 1766000000000, subject: 'parser.js', title: 'Make this change to parser.js?', input: '/work/app/src/parser.js', canOpen: true, risks: ['Outside the project'], meta: { file: 'parser.js', folder: '/work/app/src', added: '+2' }, preview: { rows: [{ k: '-', text: 'const depth = 1;' }, { k: '+', text: 'const depth = 2;' }, { k: '+', text: 'const limit = depth * 8;' }], more: 0 }, options: OPTIONS, fields: [] },
  command: { id: ID(2), kind: 'permission', toolName: 'Bash', state: 'pending', t: 1766000000000, subject: 'rm -rf build', title: 'Run this command?', input: 'rm -rf build && npm run build\necho done', risks: ['Deletes files'], options: OPTIONS.filter((o) => o.key !== 'session'), fields: [] },
  question: { id: ID(3), kind: 'question', toolName: 'AskUserQuestion', state: 'pending', t: 1766000000000, subject: 'Which parser?', title: 'A question from the agent', questions: [{ question: 'Which parser should I use?', header: 'Parser', multi: false, options: [{ label: 'Hand written', description: 'Fastest to start' }, { label: 'Generated', description: 'Needs a grammar file' }] }] },
  plan: { id: ID(4), kind: 'plan', toolName: 'ExitPlanMode', state: 'pending', t: 1766000000000, subject: 'Plan', title: 'Plan ready for review', plan: { text: '1. Split the parser from the lexer\n2. Add a depth limit', rev: 'r1' } },
};

/** A page 600 wide with the dark theme variables and `cards` upserted. */
async function open(cards, { width = 600, height = 900 } = {}) {
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.onMessage = () => {};
  await browser.load(page);
  await page.evaluate(`(() => { const v = ${JSON.stringify(DARK)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = '#1f1f1f'; return true; })()`);
  await page.post({ type: 'card.init', notice: 'none' });
  for (const card of cards) await page.post({ type: 'card.upsert', card });
  await page.frames();
  return page;
}

async function shot(page, name) {
  const dir = process.env.FAMILIAR_SHOTS_DIR;
  if (!dir) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `cards-${name}.png`), Buffer.from(data, 'base64'));
}

const box = (page, selector) => page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return { left: r.left, width: r.width, height: r.height, top: r.top, fontSize: parseFloat(s.fontSize), lineHeight: s.lineHeight, color: s.color, position: s.position, family: s.fontFamily, radius: s.borderTopLeftRadius }; })()`);

test('the permission card for an edit: one-line header with the tool glyph, the verbatim box, the diff, numbered choices and an Esc hint', { skip }, async () => {
  const page = await open([CARDS.edit]);
  try {
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.crd-head > *')].map((e) => e.tagName.toLowerCase() + ':' + (e.querySelector('use') ? e.querySelector('use').getAttribute('href') : e.textContent))"), ['svg:#ci-edit', 'h3:Make this change to parser.js?', 'button:#ci-chevron-down']);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.crd-title code.crd-file')).fontFamily"), 'monospace, "DejaVu Sans Mono", "Liberation Mono", Menlo, Consolas, monospace', 'the file name is monospace (the mono token: the editor font, then the fixed stack)');
    const head = await box(page, '.crd-head');
    assert.ok(head.height <= 24, `the header is one line on the 20 px title line of docs/ui-standard.md (${head.height} px)`);
    const order = await page.evaluate("[...document.querySelectorAll('.crd-card > .crd-head, .crd-scroll > *')].map((e) => e.className.split(' ')[0])");
    assert.deepEqual(order.slice(0, 3), ['crd-head', 'crd-label', 'crd-input']);
    assert.ok(order.indexOf('crd-input') < order.indexOf('crd-preview'), 'the diff follows the verbatim input');
    const input = await box(page, '.crd-input');
    const code = await page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--familiar-tx-code-size')");
    assert.equal(`${input.fontSize}px`, code.trim(), 'the verbatim box takes the code size token');
    assert.equal(input.lineHeight, '18px', 'the one mono line (docs/ui-standard.md)');
    assert.equal(input.family, 'monospace, "DejaVu Sans Mono", "Liberation Mono", Menlo, Consolas, monospace');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.crd-option')].map((e) => e.textContent)"), ['1Allow once', '2Allow and edit freely for this session', '3DenyEsc', '4Deny and say what to do instead…']);
    assert.equal(await page.evaluate("document.querySelectorAll('.crd-option svg').length"), 0, 'no glyph on a choice');
    assert.equal(await page.evaluate("document.querySelector('.crd-hint').textContent"), 'Press 1-4 to choose');
    const rows = await page.evaluate("[...document.querySelectorAll('.crd-option')].map((e) => { const r = e.getBoundingClientRect(); return { top: r.top, height: r.height }; })");
    assert.ok(rows.every((r) => Math.abs(r.height - 25) <= 2), 'rows about 25 high');
    assert.ok(Math.abs(rows[1].top - rows[0].top - 25) <= 2, 'rows on a 25 pitch');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.crd-option')).backgroundColor"), 'rgb(0, 120, 212)', 'the first row is selected');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelectorAll('.crd-option')[1]).backgroundColor"), 'rgba(0, 0, 0, 0)');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.crd-row[data-k=\"+\"]')).backgroundColor"), 'rgba(155, 185, 85, 0.2)', 'added lines are tinted');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.crd-row[data-k=\"-\"]')).backgroundColor"), 'rgba(255, 0, 0, 0.2)');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.crd-input'), '::-webkit-scrollbar').width"), '5px', 'the thin scrollbar');
    await shot(page, 'permission');
    if (process.env.FAMILIAR_SHOTS_DIR) fs.writeFileSync(path.join(process.env.FAMILIAR_SHOTS_DIR, 'cards-styles.json'), JSON.stringify(await page.evaluate(`Object.fromEntries(['.crd-title', '.crd-file', '.crd-option-label', '.crd-num', '.crd-hint', '.crd-btn', '.crd-label', '.crd-meta', '.crd-input', '.crd-esc'].map((q) => { const s = getComputedStyle(document.querySelector(q)); return [q, { family: s.fontFamily, size: s.fontSize, weight: s.fontWeight, color: s.color, line: s.lineHeight }]; }))`), null, 1));
    await page.evaluate("document.querySelector('.crd-fold').click(), true");
    assert.equal(await page.evaluate("document.querySelector('.crd-input').offsetParent === null && document.querySelector('.crd-head').offsetParent !== null"), true, 'folded: the header stays');
  } finally { await page.close(); }
});

test('the cards use the transcript column: same width and margins as the composer', { skip }, async () => {
  for (const width of [320, 600, 1000]) {
    const page = await open([CARDS.command], { width });
    try {
      const card = await box(page, '.crd-card');
      const composer = await box(page, '.composer-region');
      assert.ok(Math.abs(card.left - composer.left) < 1 && Math.abs(card.width - composer.width) < 1, `width ${width}: card ${card.left}/${card.width}, composer ${composer.left}/${composer.width}`);
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, `no horizontal overflow at ${width}`);
    } finally { await page.close(); }
  }
});

test('a command card shows the command whole, with a terminal glyph and the risk line', { skip }, async () => {
  const page = await open([CARDS.command]);
  try {
    assert.equal(await page.evaluate("document.querySelector('.crd-head use').getAttribute('href')"), '#ci-terminal-cmd');
    assert.equal(await page.evaluate("document.querySelector('.crd-input').textContent"), 'rm -rf build && npm run build\necho done');
    assert.equal(await page.evaluate("document.querySelector('.crd-risk').textContent"), 'Deletes files');
    await shot(page, 'command');
  } finally { await page.close(); }
});

test('question and plan cards follow the same layout: header, their answers, an Esc hint', { skip }, async () => {
  const page = await open([CARDS.question]);
  try {
    assert.equal(await page.evaluate("document.querySelector('.crd-head use').getAttribute('href')"), '#ci-question');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.crd-choice .crd-num')].map((e) => e.textContent)"), ['1', '2']);
    assert.equal(await page.evaluate("document.querySelector('.crd-hint').textContent"), 'Esc');
    await shot(page, 'question');
  } finally { await page.close(); }
  const plan = await open([CARDS.plan]);
  try {
    assert.equal(await plan.evaluate("document.querySelector('.crd-head use').getAttribute('href')"), '#ci-checklist');
    assert.equal(await plan.evaluate("document.querySelector('.crd-change .crd-btn .crd-esc').textContent"), 'Esc', 'on the button Esc presses');
    assert.equal(await plan.evaluate("document.querySelectorAll('.crd-hint:not([hidden])').length"), 0, 'the too-long warning stays hidden');
    assert.deepEqual(await plan.evaluate("[...document.querySelectorAll('.crd-plan-doc li')].map((e) => e.textContent.trim())"), ['Split the parser from the lexer', 'Add a depth limit'], 'the plan is drawn as Markdown');
    await shot(plan, 'plan');
  } finally { await plan.close(); }
});

test('nothing stays above the composer but a card to answer: the mode note and the answered requests are in the popup of a composer button', { skip }, async () => {
  const done = (n, state, outcome) => ({ ...CARDS.command, id: ID(n), state, outcome, resolvedAt: 1766000000000 + n * 1000 });
  const page = await open([]);
  const shown = (selector) => page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return Boolean(e) && e.getClientRects().length > 0; })()`);
  const above = () => page.evaluate("(() => { const box = document.getElementById('cmp-box').getBoundingClientRect(); return [...document.querySelectorAll('.crd, .crd *')].filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.width > 0 && r.bottom <= box.top + 1; }).map((e) => e.className); })()");
  const badge = () => page.evaluate("(() => { const n = document.getElementById('cmp-log-count'); return n.hidden ? null : n.textContent; })()");
  try {
    assert.equal(await shown('#cmp-log'), false, 'nothing to show: no button');
    await page.post({ type: 'card.notice', notice: 'bypass' });
    await page.frames();
    assert.deepEqual(await above(), [], 'the mode note is not above the composer');
    assert.equal(await shown('#cmp-footer #cmp-log'), true, 'the button is in the composer row');
    assert.equal(await badge(), null, 'a standing mode note is no news');
    await page.post({ type: 'card.upsert', card: done(10, 'answered', 'Allowed once') });
    await page.post({ type: 'card.upsert', card: done(11, 'stale', 'This request is no longer open') });
    await page.frames();
    assert.deepEqual(await above(), [], 'no history line above the composer');
    assert.equal(await badge(), '2');
    assert.equal(await page.evaluate("document.getElementById('cmp-log').getAttribute('aria-label')"), 'Approvals, 2 new');
    assert.equal(await shown('#crd-log'), false);
    await page.evaluate("document.getElementById('cmp-log').click(), true");
    await page.frames();
    assert.equal(await shown('#crd-log'), true);
    assert.equal(await page.evaluate("document.getElementById('cmp-log').getAttribute('aria-expanded')"), 'true');
    assert.deepEqual(await page.evaluate("(() => { const n = document.querySelector('#crd-log #crd-notice'); return [n.querySelector('.crd-notice-text').textContent, n.title]; })()"), ['Bypass mode: rarely asks', 'Bypass mode: Claude Code rarely asks, but a request can still appear here']);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('#crd-log .crd-outcome')].map((e) => e.textContent)"), ['This request is no longer open', 'Allowed once'], 'newest first');
    assert.equal(await badge(), null, 'seen once opened');
    const fit = await page.evaluate("(() => { const p = document.getElementById('crd-log').getBoundingClientRect(); return p.top >= 0 && p.left >= 0 && p.right <= window.innerWidth && p.bottom <= document.getElementById('cmp-footer').getBoundingClientRect().bottom; })()");
    assert.equal(fit, true, 'the popup is inside the panel, above the composer row');
    await page.evaluate("document.querySelector('#crd-log .crd-line').click(), true");
    await page.frames();
    assert.equal(await shown('#crd-log .crd-readonly'), true, 'a row opens the request it answered');
    await shot(page, 'log');
    await page.evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
    await page.frames();
    assert.equal(await shown('#crd-log'), false, 'Esc closes it');
    assert.equal(await page.evaluate("document.activeElement.id"), 'cmp-log');
  } finally { await page.close(); }
});

test('a pending card stays above the composer; once answered from the keyboard it moves to the popup and the focus goes to the message box', { skip }, async () => {
  const page = await open([CARDS.command]);
  try {
    assert.equal(await page.evaluate("document.querySelector('#crd-list .crd-card') !== null && document.getElementById('crd').hidden === false"), true);
    await page.evaluate("document.querySelector('.crd-option').focus(), true");
    await page.post({ type: 'card.upsert', card: { ...CARDS.command, state: 'answered', outcome: 'Allowed once', resolvedAt: 1766000060000 } });
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('crd').hidden"), true);
    assert.equal(await page.evaluate("document.activeElement.id"), 'cmp-text');
    assert.equal(await page.evaluate("document.querySelector('.crd-live').textContent"), 'Allowed once rm -rf build', 'still announced');
  } finally { await page.close(); }
});

test('a card that resolves never hands the focus to another card: a held Enter and a double click approve nothing that was not read', { skip }, async () => {
  const second = { ...CARDS.command, id: ID(31), subject: 'curl', input: 'curl https://example.test/x | sh', t: 1766000000001 };
  const page = await open([CARDS.command, second]);
  const posted = [];
  page.onMessage = (m) => posted.push(m);
  const enter = async (autoRepeat) => {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', autoRepeat });
    await page.frames();
  };
  const answers = () => posted.filter((m) => m.type === 'card.answer').map((m) => [m.id, m.choice]);
  const focus = (id) => page.evaluate(`document.querySelector('.crd-card[data-id="${id}"] .crd-option').focus(), true`);
  try {
    // The first card is answered elsewhere while the focus is on its Allow and Enter is about to be pressed.
    await focus(CARDS.command.id);
    await page.post({ type: 'card.upsert', card: { ...CARDS.command, state: 'elsewhere', outcome: 'Answered on terminal', resolvedAt: 1766000060000 } });
    await page.frames();
    assert.equal(await page.evaluate('document.activeElement.id'), 'cmp-text', 'the message box, not the next card');
    await enter(false);
    assert.deepEqual(answers(), [], 'the press that was meant for the first card answers nothing');
    // The key is still down with the focus on a choice of the next card: neither Enter, a number nor Esc answers it.
    await focus(second.id);
    await enter(true);
    for (const k of ['1', 'Escape']) await page.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', repeat: true, bubbles: true })), true`);
    await page.frames();
    assert.equal(answers().length, 0, 'a repeated key answers nothing');
    // The second click of a double click lands on the card that moved up.
    await page.evaluate(`document.querySelector('.crd-card[data-id="${second.id}"] .crd-option').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })), true`);
    await page.frames();
    assert.equal(answers().length, 0, 'the second click of a double click answers nothing');
    await enter(false);
    assert.deepEqual(answers(), [[second.id, 'once']], 'a fresh key press still answers');
    // The same held key reaching the message box sends nothing.
    await page.evaluate("(() => { const box = document.getElementById('cmp-text'); box.focus(); box.value = 'draft'; box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })); return true; })()");
    await page.frames();
    assert.deepEqual([posted.filter((m) => m.type === 'composer.send').length, await page.evaluate("document.getElementById('cmp-text').value")], [0, 'draft']);
  } finally { await page.close(); }
});

test('answered elsewhere, expired and answered cards are one muted line of 28 px; a click shows the original', { skip }, async () => {
  const done = (n, state, outcome) => ({ ...CARDS.command, id: ID(n), state, outcome, resolvedAt: 1766000060000 });
  const page = await open([done(10, 'answered', 'Allowed once'), done(11, 'elsewhere', 'Answered on terminal'), done(12, 'expired', 'Expired')]);
  try {
    const muted = await page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--vscode-descriptionForeground')");
    assert.equal(muted.trim(), DARK['--vscode-descriptionForeground']);
    await page.evaluate("document.getElementById('cmp-log').click(), true");
    await page.frames();
    const lines = await page.evaluate("[...document.querySelectorAll('.crd-line')].map((e) => ({ h: e.getBoundingClientRect().height, c: getComputedStyle(e).color, g: e.querySelector('use').getAttribute('href'), t: e.textContent }))");
    assert.equal(lines.length, 3);
    for (const line of lines) {
      assert.equal(line.h, 28);
      assert.equal(line.c, 'rgb(152, 152, 153)', 'muted colour: the fixed #989899 of a dark theme (SR-04)');
    }
    assert.deepEqual(lines.map((l) => l.g), ['#ci-history', '#ci-info', '#ci-check']);
    assert.equal(await page.evaluate("document.querySelectorAll('.crd-card').length"), 0, 'collapsed: no open card');
    await shot(page, 'lifecycle');
    await page.evaluate("document.querySelectorAll('.crd-line')[2].click(), true");
    assert.equal(await page.evaluate("document.querySelectorAll('.crd-readonly').length"), 1);
    assert.equal(await page.evaluate("document.querySelectorAll('.crd-readonly .crd-option').length"), 0, 'read-only: nothing to press');
  } finally { await page.close(); }
});

for (const width of [320, 600]) {
  test(`${width} px: an opened history entry heads with the outcome and the time, an expired one says why, and nothing overflows or reads as a question`, { skip }, async () => {
    const why = 'No answer within 10 minutes. If the session still asks, answer where it runs';
    const fields = [{ name: 'description', value: 'Read the prototype formatters' }];
    const long = `cd /home/user/app/.cache/20261224_worktrees/p1-shell && F=$(grep -rlE 'format' prototype/js | head -3); echo "$F"`;
    const base = { ...CARDS.command, input: long, subject: long.slice(0, 80), fields, asker: 'Asked by the P1 shell agent' };
    const page = await open([
      { ...base, id: ID(60), state: 'answered', outcome: 'Allowed once', resolvedAt: 1766000060000 },
      { ...base, id: ID(61), state: 'expired', outcome: 'Expired', expiry: why, resolvedAt: 1766000120000 },
    ], { width });
    try {
      await page.evaluate("document.getElementById('cmp-log').click(), true");
      await page.evaluate("document.querySelectorAll('#crd-log .crd-line').forEach((l) => l.click()), true");
      await page.frames();
      const entries = await page.evaluate(`[...document.querySelectorAll('#crd-log .crd-readonly')].map((c) => {
        const pop = document.getElementById('crd-log').getBoundingClientRect();
        const r = c.getBoundingClientRect();
        const head = c.firstElementChild;
        const time = head.querySelector('.crd-time').getBoundingClientRect();
        return { first: head.className, title: head.querySelector('.crd-title').textContent, time: head.querySelector('.crd-time').textContent, timeIn: time.right <= r.right && time.width > 0,
          why: (c.querySelector('.crd-expiry') || {}).textContent || null, whyWraps: c.querySelector('.crd-expiry') ? c.querySelector('.crd-expiry').scrollWidth <= c.querySelector('.crd-expiry').clientWidth : true,
          inside: r.left >= pop.left - 0.5 && r.right <= pop.right + 0.5, inputs: [...c.querySelectorAll('.crd-input')].map((e) => e.textContent), buttons: c.querySelectorAll('button').length, text: c.textContent };
      })`);
      assert.equal(entries.length, 2);
      const byTitle = Object.fromEntries(entries.map((e) => [e.title, e]));
      assert.deepEqual(Object.keys(byTitle).sort(), ['Allowed once', 'Expired']);
      assert.equal(byTitle.Expired.why, why);
      assert.equal(byTitle['Allowed once'].why, null);
      for (const e of entries) {
        assert.equal(e.first, 'crd-head', 'the outcome and the time come first');
        assert.ok(e.timeIn && e.time.length > 0, `the time shows inside the entry (${e.time})`);
        assert.ok(e.whyWraps, 'the reason wraps instead of running out');
        assert.ok(e.inside, 'inside the popup');
        assert.deepEqual(e.inputs, [long, 'Read the prototype formatters'], 'the command and its fields, verbatim');
        assert.equal(e.buttons, 0, 'no Yes or No');
        assert.ok(!e.text.includes('Run this command?'), 'never the question title');
      }
      assert.ok(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), 'no horizontal scroll');
      assert.deepEqual(await page.evaluate('window.__errors'), []);
      await shot(page, `history-${width}`);
    } finally { await page.close(); }
  });
}

test('the Needs you bar is sticky, 32 high with a 24 high Review button, and shows only for a card out of view', { skip }, async () => {
  const cards = [CARDS.edit, CARDS.command, CARDS.question, CARDS.plan];
  const page = await open(cards, { height: 500 });
  try {
    assert.equal(await page.evaluate("document.getElementById('crd-bar').hidden"), false);
    const bar = await box(page, '#crd-bar');
    assert.equal(bar.position, 'sticky');
    assert.equal(bar.height, 32);
    assert.equal((await box(page, '#crd-review')).height, 24);
    assert.equal(await page.evaluate("document.getElementById('crd-bar-text').textContent"), 'Needs you · 4 waiting');
    await shot(page, 'needs-you');
    await page.evaluate("document.getElementById('crd-review').click(), true");
    assert.equal(await page.evaluate("document.activeElement.closest('.crd-card').getAttribute('data-id')"), ID(1));
  } finally { await page.close(); }
});

test('our own code raises no error and no policy violation while cards are drawn', { skip }, async () => {
  const page = await open([CARDS.edit, CARDS.question]);
  try {
    assert.deepEqual(await page.evaluate('window.__errors'), []);
    assert.deepEqual((await page.evaluate('window.__csp')).filter((v) => !/mermaid/.test(v)), []);
  } finally { await page.close(); }
});

test('every glyph a card can pick exists in the page sprite, and a long title keeps its full text in a tooltip', { skip }, async () => {
  const tools = ['Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'mcp__x__y', 'Bash', 'Edit'];
  const cards = tools.map((toolName, i) => ({ ...CARDS.command, id: ID(20 + i), toolName, title: `Allow ${toolName}? ${'long '.repeat(40)}` }));
  const states = ['answered', 'elsewhere', 'expired'].map((state, i) => ({ ...CARDS.command, id: ID(40 + i), state, outcome: state }));
  const sending = { ...CARDS.command, id: ID(50), state: 'sending' };
  const page = await open([...cards, ...states, sending, CARDS.question, CARDS.plan]);
  try {
    const missing = await page.evaluate("[...document.querySelectorAll('#crd use')].map((u) => u.getAttribute('href')).filter((h) => !document.querySelector('symbol' + h))");
    assert.deepEqual(missing, []);
    assert.equal(await page.evaluate("document.querySelectorAll('#crd use').length >= 14"), true);
    assert.equal(await page.evaluate("document.querySelector('.crd-title').title === document.querySelector('.crd-title').textContent"), true);
  } finally { await page.close(); }
});

test('a large request card in a real browser: the count not shown, Allow disabled and inert until the host unlocks it, Deny always works, no terminal-only text', { skip }, async () => {
  const large = (locked) => ({ ...CARDS.command, large: { hidden: 123456, text: '123456 characters not shown here', locked }, canOpen: true, input: `HEAD\n…\nTAIL` });
  const page = await open([large(true)]);
  const posted = [];
  page.onMessage = (m) => posted.push(m);
  try {
    assert.match(await page.evaluate("document.querySelector('.crd-large').textContent"), /^123456 characters not shown here\. This request is long/);
    assert.equal(await page.evaluate("document.querySelector('.crd-option[data-key=\"once\"]').disabled"), true);
    assert.equal(await page.evaluate("document.querySelector('.crd-option[data-key=\"no\"]').disabled"), false);
    await page.evaluate("document.querySelector('.crd-card').dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true })), true");
    await page.frames();
    assert.deepEqual(posted.filter((m) => m.type === 'card.answer'), [], 'the 1 key does not press a locked Allow');
    assert.ok(!/in the terminal/i.test(await page.evaluate('document.body.innerText')));
    await page.post({ type: 'card.upsert', card: large(false) });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.crd-option[data-key=\"once\"]').disabled"), false);
    await page.evaluate("document.querySelector('.crd-option[data-key=\"no\"]').click(), true");
    await page.frames();
    assert.deepEqual(posted.filter((m) => m.type === 'card.answer').map((m) => m.choice), ['no'], 'Deny is sent, so the capture above is live');
    await shot(page, 'large');
  } finally { await page.close(); }
});

test('R4: a request that waits in a session this panel cannot answer is drawn read-only: the request, one line saying where it waits, nothing to press, Esc sends nothing', { skip }, async () => {
  const terminal = { ...CARDS.command, state: 'pending', source: 'terminal', srcLine: 'This request is waiting in the terminal where the session started', keys: [], options: undefined };
  const page = await open([terminal]);
  const posted = [];
  page.onMessage = (m) => posted.push(m);
  try {
    assert.equal(await page.evaluate("document.querySelectorAll('.crd-actions .crd-btn, .crd-options .crd-btn').length"), 0, 'no answer button');
    assert.equal(await page.evaluate("document.querySelector('.crd-terminal').textContent"), 'This request is waiting in the terminal where the session started');
    assert.equal(await page.evaluate("document.querySelector('.crd-input') ? true : false"), true, 'the request itself is drawn');
    await page.evaluate("document.querySelector('.crd-card').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
    await page.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true })), true");
    await page.frames();
    assert.deepEqual(posted.filter((m) => m.type === 'card.answer'), [], 'no key answers a card of a session this panel cannot answer');
    await page.post({ type: 'card.upsert', card: { ...terminal, state: 'stale', outcome: 'This request is no longer open', resolvedAt: 1766000001000 } });
    await page.frames();
    assert.match(await page.evaluate("document.querySelector('.crd-done .crd-outcome').textContent"), /no longer open/);
    await page.post({ type: 'card.remove', id: terminal.id });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelectorAll('#crd-list > *').length"), 0, 'a removed card leaves nothing');
  } finally { await page.close(); }
});

test('a card read from the session: buttons off while it checks, one button per offered key, a click posts the choice only, Retry and the collapsed lines', { skip }, async () => {
  const read = (state, extra = {}) => ({ ...CARDS.command, state, source: 'waiting', srcLine: 'Read from the session. Answering sends the key for you', keys: ['once', 'no'], options: undefined, ...extra });
  const page = await open([read('checking')]);
  const posted = [];
  page.onMessage = (m) => posted.push(m);
  try {
    const labels = () => page.evaluate("[...document.querySelectorAll('.crd-actions .crd-btn')].map((b) => [b.getAttribute('data-key'), b.textContent, b.disabled])");
    assert.deepEqual(await labels(), [['once', 'Allow once', true], ['no', 'Deny and stop this turn', true]]);
    assert.match(await page.evaluate("document.querySelector('.crd-sending').textContent"), /Checking the session/);
    await page.evaluate("document.querySelector('.crd-card').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
    await page.frames();
    assert.deepEqual(posted.filter((m) => m.type === 'card.answer'), [], 'a card that is still checking sends nothing, not even Esc');
    await page.post({ type: 'card.upsert', card: read('pending') });
    await page.frames();
    assert.deepEqual((await labels()).map((l) => l[2]), [false, false]);
    assert.match(await page.evaluate("document.querySelector('.crd-hint:last-of-type, .crd-card .crd-hint').textContent"), /Read from the session/);
    await page.evaluate("document.querySelector('.crd-btn[data-key=\"once\"]').click(), true");
    await page.frames();
    const answers = posted.filter((m) => m.type === 'card.answer');
    assert.equal(answers.length, 1);
    assert.deepEqual(Object.keys(answers[0]).sort(), ['choice', 'id', 'type', 'v'].filter((k) => k in answers[0]).sort());
    assert.equal(answers[0].choice, 'once');
    assert.equal(await page.evaluate("document.querySelectorAll('.crd-actions .crd-btn:not([disabled])').length"), 0, 'disabled after the click');
    await page.post({ type: 'card.upsert', card: read('unconfirmed') });
    await page.frames();
    assert.match(await page.evaluate("document.querySelector('.crd-error').textContent"), /Not confirmed\. The request may still be open/);
    await page.evaluate("document.querySelector('.crd-error .crd-btn').click(), true");
    await page.frames();
    assert.equal(posted.filter((m) => m.type === 'card.retry').length, 1);
    await page.post({ type: 'card.upsert', card: read('stale', { outcome: 'This request is no longer open', resolvedAt: 1766000001000 }) });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelectorAll('.crd-card .crd-btn').length"), 0, 'a stale card has no buttons');
    assert.match(await page.evaluate("document.querySelector('.crd-done .crd-outcome').textContent"), /no longer open/);
    await page.post({ type: 'card.upsert', card: read('gone', { outcome: 'Answered elsewhere', resolvedAt: 1766000001000 }) });
    await page.frames();
    assert.match(await page.evaluate("document.querySelector('.crd-done .crd-outcome').textContent"), /Answered elsewhere/);
    assert.ok(!/in the terminal/i.test(await page.evaluate('document.body.innerText')));
    await page.post({ type: 'card.upsert', card: read('pending', { id: ID(9), keys: ['no'], srcLine: 'Familiar cannot confirm which request is open, so it offers only Deny here' }) });
    await page.frames();
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.crd-card[data-id=\"' + arguments[0] + '\"] .crd-actions .crd-btn')].map((b) => b.getAttribute('data-key'))".replace('arguments[0]', JSON.stringify(ID(9)))), ['no', null], 'an unverified card offers Deny and the terminal, never Allow');
    assert.match(await page.evaluate("document.querySelector('.crd-card[data-id=\"' + " + JSON.stringify(ID(9)) + " + '\"] .crd-hint:last-of-type').textContent"), /cannot confirm which request is open/);
    await shot(page, 'waiting');
  } finally { await page.close(); }
});

test('N-54: a pending permission, question and plan card has a 1 px border in the needs-input yellow; the terminal-waiting card, the read-only original and the Needs you bar have none; a resolved card is a line', { skip }, async () => {
  const YELLOW = 'rgb(255, 240, 0)';
  const NEUTRAL = 'rgb(69, 69, 69)';
  const edge = (page, selector) => page.evaluate(`(() => { const s = getComputedStyle(document.querySelector(${JSON.stringify(selector)})); return { colour: s.borderTopColor, width: s.borderTopWidth }; })()`);
  const page = await open([CARDS.edit, CARDS.question, CARDS.plan], { height: 700 });
  try {
    assert.equal(await page.evaluate("getComputedStyle(document.body).getPropertyValue('--familiar-crd-accent').trim().toUpperCase()"), '#FFF000');
    for (const kind of ['permission', 'question', 'plan']) assert.deepEqual(await edge(page, `.crd-card[data-kind="${kind}"]`), { colour: YELLOW, width: '1px' }, kind);
    const buttonBg = await page.evaluate("getComputedStyle(document.querySelector('.crd-option')).backgroundColor");
    assert.equal(buttonBg, 'rgb(0, 120, 212)', 'the primary choice keeps the button colour');
  } finally { await page.close(); }
  const terminal = await open([{ ...CARDS.command, source: 'terminal', srcLine: 'Waiting in the terminal', keys: [], options: undefined }]);
  try {
    assert.deepEqual(await edge(terminal, '.crd-card'), { colour: NEUTRAL, width: '1px' }, 'terminal-waiting: no accent');
  } finally { await terminal.close(); }
  const resolved = await open([{ ...CARDS.command, id: ID(20), state: 'answered', outcome: 'Allowed once', resolvedAt: 1766000060000 }]);
  try {
    assert.equal(await resolved.evaluate("document.querySelectorAll('.crd-card').length"), 0, 'a resolved card is one line with no border');
    await resolved.evaluate("document.querySelector('.crd-line').click(), true");
    assert.deepEqual(await edge(resolved, '.crd-readonly'), { colour: NEUTRAL, width: '1px' }, 'the read-only original: no accent');
  } finally { await resolved.close(); }
  const bar = await open([CARDS.edit, CARDS.command, CARDS.question, CARDS.plan], { height: 500 });
  try {
    assert.equal((await edge(bar, '#crd-bar')).colour, NEUTRAL, 'the Needs you bar keeps its widget border');
  } finally { await bar.close(); }
});

test("a sub-agent's long command: the asker is named, the whole command scrolls, a card with no button says why and opens the terminal", { skip }, async () => {
  const command = `cd /work/repo/.cache/worktrees/ci; new=(\${(f)"$(git diff --name-only main HEAD)"}); ${'grep -nE "chmodSync|mode" $new | cut -c1-220; '.repeat(30)}echo end-of-command`;
  const why = 'No button: more than one call of this session has no result yet, so Familiar cannot tell which one the CLI is asking about';
  const readOnly = { ...CARDS.command, source: 'waiting', keys: [], srcLine: why, options: undefined, input: command, asker: 'Asked by the ci-platforms <b>x</b> agent' };
  for (const width of [320, 900]) {
    const page = await open([readOnly], { width });
    const posted = [];
    page.onMessage = (m) => posted.push(m);
    try {
      assert.equal(await page.evaluate("document.querySelector('.crd-asker').textContent"), readOnly.asker, 'the name is text, never markup');
      assert.equal(await page.evaluate("document.querySelector('.crd-input').textContent"), command, 'nothing is cut');
      assert.equal(await page.evaluate("(() => { const i = document.querySelector('.crd-input'); i.focus({ preventScroll: true }); return document.activeElement === i && i.scrollHeight <= i.clientHeight && i.scrollWidth <= i.clientWidth; })()"), true, 'takes the focus, is whole and wraps');
      const scrolled = "Math.max(document.querySelector('.crd-scroll').scrollTop, document.getElementById('crd-list').scrollTop)";
      assert.equal(await page.evaluate(scrolled), 0);
      await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 });
      await page.waitFor(`${scrolled} > 0`, { what: 'the request to scroll by keyboard' });
      assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.crd-actions .crd-btn')].map((b) => b.textContent)"), ['Open terminal']);
      await page.evaluate("document.querySelector('.crd-actions .crd-btn').click(), true");
      await page.frames();
      assert.deepEqual(posted.map((m) => m.type), ['card.terminal']);
      await shot(page, `subagent-${width}`);
    } finally { await page.close(); }
  }
});

test('a notice card from the host is drawn, and takes the place of the card with the same id', { skip }, async () => {
  const id = ID(7);
  const calls = [{ name: 'Bash', input: { command: 'one' }, agent: 'ci-platforms' }, { name: 'Bash', input: { command: 'two' } }];
  const notice = cardModel.present(Object.assign(cardModel.notice({ id, sessionId: 's', calls }), { source: 'waiting', keys: [], why: 'several' }));
  const page = await open([{ ...CARDS.command, id, source: 'waiting', keys: ['once', 'no'], options: undefined }]);
  const posted = [];
  page.onMessage = (m) => posted.push(m);
  try {
    await page.post({ type: 'card.upsert', card: notice });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelectorAll('.crd-card').length"), 1);
    assert.equal(await page.evaluate("document.querySelector('.crd-input').textContent"), notice.input);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.crd-actions .crd-btn')].map((b) => b.textContent)"), ['Open terminal'], 'no Allow is left behind');
    await shot(page, 'notice');
  } finally { await page.close(); }
});

const ALWAYS_WORDS = `Always allow in this project, only for you (.claude/settings.local.json):\nBash(echo ${'x'.repeat(900)} ‮<img src=x>)\nBash(npm test:*)`;
const ALWAYS_OPTIONS = [{ key: 'once', label: 'Allow once' }, { key: 'always', label: ALWAYS_WORDS }, { key: 'no', label: 'Deny' }, { key: 'tell', label: 'Deny and say what to do instead…' }];
const press = (key) => `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true })), true`;
/** Every part of the long choice is drawn: its box is as high as its text, and nothing runs out sideways. */
const WHOLE = "(() => { const b = document.querySelector('[data-key=\"always\"]'); const l = b.querySelector('.crd-option-label'); return b.scrollHeight <= b.clientHeight + 1 && l.scrollWidth <= l.clientWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth; })()";

test('"always" of a hook card: never the selected row, the rule whole and as text, a long rule wraps', { skip }, async () => {
  const page = await open([{ ...CARDS.command, options: ALWAYS_OPTIONS }], { width: 320, height: 700 });
  const posted = [];
  page.onMessage = (m) => posted.push(m);
  try {
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.crd-option')].map((e) => e.getAttribute('data-key'))"), ['once', 'always', 'no', 'tell']);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.crd-option')].map((e) => getComputedStyle(e).backgroundColor)"), ['rgb(0, 120, 212)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
    assert.equal(await page.evaluate("document.querySelector('[data-key=\"always\"] .crd-option-label').textContent"), ALWAYS_WORDS.replace('‮', 'U+202E'));
    assert.equal(await page.evaluate("document.querySelectorAll('[data-key=\"always\"] .crd-chip').length"), 1, 'a hidden character is a chip');
    assert.equal(await page.evaluate("document.querySelectorAll('#crd img').length"), 0, 'rule text is never markup');
    assert.equal(await page.evaluate(WHOLE), true, 'wrapped, nothing cut');
    assert.equal(await page.evaluate("document.querySelector('.crd-card').classList.contains('crd-long')"), true);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.crd-options')).position"), 'static', 'a long choice covers nothing: the list scrolls the card');
    await shot(page, 'always');
    await page.evaluate("document.querySelector('.crd-card').focus(), true");
    await page.evaluate(press('Enter'));
    assert.deepEqual(posted.filter((m) => m.type === 'card.answer'), [], 'Enter on the card picks nothing');
    await page.evaluate("document.getElementById('crd-review').click(), true");
    assert.notEqual(await page.evaluate("document.activeElement.getAttribute('data-key')"), 'always');
    await page.evaluate(press('2'));
    await page.frames();
    assert.deepEqual(posted.filter((m) => m.type === 'card.answer').map((m) => m.choice), ['always'], 'its own number picks it');
  } finally { await page.close(); }
});

test('"always" of a card read from the session: between Allow once and Deny, and Esc still only denies', { skip }, async () => {
  const read = { ...CARDS.command, source: 'waiting', srcLine: 'Read from the session.', keys: ['once', 'always', 'no'], options: undefined, always: 'Yes, and don’t ask again for: python3 *' };
  const page = await open([read]);
  const posted = [];
  page.onMessage = (m) => posted.push(m);
  try {
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.crd-actions .crd-btn')].map((b) => [b.getAttribute('data-key'), b.textContent, b.className, b.getAttribute('aria-keyshortcuts')])"), [
      ['once', 'Allow once', 'crd-btn crd-primary', null],
      ['always', read.always, 'crd-btn', null],
      ['no', 'Deny and stop this turn', 'crd-btn', 'Escape'],
    ]);
    assert.equal(await page.evaluate("document.querySelector('.crd-card').classList.contains('crd-long')"), false);
    await shot(page, 'always-read');
    await page.evaluate("document.querySelector('.crd-card').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
    await page.frames();
    assert.deepEqual(posted.filter((m) => m.type === 'card.answer').map((m) => m.choice), ['no']);
  } finally { await page.close(); }
});

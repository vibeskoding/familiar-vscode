'use strict';
// The status row under the composer box in a real browser at 320, 400 and 600 px: branch with a glyph and pull request; one line that never wraps (FC-CMP-11 spirit), what does not fit dropped in order; clicks post the actions. The agents appear only as the
// footer chip (no list above the text, owner 2026-12-22). Skipped, with the reason, when no Chrome is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
const { composerSession } = require('../support/composer-session');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

const SESSION = (extra = {}) => ({
  type: 'composer.session',
  ...composerSession({ mode: 'bypassPermissions', modes: ['default', 'bypassPermissions'], modeNext: 'default', model: 'claude-sonnet-5-5', effort: 'low', tokens: { used: 90000, limit: 1000000 }, ctx: null, agents: 3, tasks: 0, ...extra }),
});
const GIT = (extra = {}) => ({ type: 'composer.git', branch: { name: 'main', detached: false }, pr: { number: 15, state: 'OPEN' }, ...extra });
async function open(width, { session = {}, git = GIT() } = {}) {
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  const sent = [];
  page.onMessage = (m) => sent.push(m);
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('window.familiarPanel && window.familiarComposer && document.getElementById("cmp-footer")', { what: 'the composer' });
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post(SESSION(session));
  if (git) await page.post(git);
  await page.frames();
  return { page, sent };
}

const probe = (page) => page.evaluate(`(() => {
  const vis = (id) => { const n = document.getElementById(id); return !n.hidden && getComputedStyle(n).display !== 'none'; };
  const status = document.getElementById('cmp-status');
  const r = status.getBoundingClientRect();
  const kids = ['cmp-branch', 'cmp-pr'].filter(vis).map((id) => { const b = document.getElementById(id).getBoundingClientRect(); return { id, top: b.top, bottom: b.bottom, left: b.left, right: b.right }; });
  return { hidden: status.hidden, height: r.height, left: r.left, right: r.right, scroll: status.scrollWidth, client: status.clientWidth, kids, viewport: document.documentElement.clientWidth,
    branch: document.getElementById('cmp-branch-text').textContent, pr: document.getElementById('cmp-pr-text').textContent, 
    glyph: document.querySelector('#cmp-branch use').getAttribute('href'), errors: window.__errors, docScroll: document.documentElement.scrollWidth };
})()`);

for (const width of [320, 400, 600]) {
  test(`status row at ${width} px: one line, inside the box column, branch with its glyph and PR; nothing wraps or scrolls the page`, { skip }, async () => {
    const { page } = await open(width);
    try {
      const s = await probe(page);
      assert.equal(s.hidden, false);
      assert.equal(s.branch, 'main');
      assert.equal(s.glyph, '#ci-git-branch');
      assert.equal(s.pr, 'PR #15');
      assert.equal(s.kids.length, 2, `branch and PR stay at ${width}: ${JSON.stringify(s.kids.map((k) => k.id))}`);
      assert.ok(s.height <= 20, `one line: ${s.height}`);
      assert.ok(s.scroll <= s.client, `nothing cut off: ${s.scroll} > ${s.client}`);
      assert.equal(new Set(s.kids.map((k) => Math.round((k.top + k.bottom) / 2))).size, 1, 'every item on one line');
      assert.ok(s.kids.every((k) => k.left >= s.left - 0.5 && k.right <= s.right + 0.5), 'inside the row');
      assert.ok(s.docScroll <= s.viewport, 'no horizontal page scroll');
      assert.deepEqual(s.errors, []);
    } finally {
      await page.close();
    }
  });
}

test('status row: a long branch name is cut with an ellipsis and the row stays one line; the full name is in the label', { skip }, async () => {
  const name = 'feature/a-very-long-branch-name-that-keeps-going-and-going-and-going-and-going-and-going';
  const { page } = await open(320, { git: GIT({ branch: { name, detached: false } }) });
  try {
    const r = await page.evaluate(`(() => { const t = document.getElementById('cmp-branch-text'); const b = document.getElementById('cmp-branch'); return { cut: t.scrollWidth > t.clientWidth, overflow: getComputedStyle(t).textOverflow, label: b.getAttribute('aria-label'), h: document.getElementById('cmp-status').getBoundingClientRect().height, scroll: document.getElementById('cmp-status').scrollWidth, client: document.getElementById('cmp-status').clientWidth }; })()`);
    assert.equal(r.cut, true);
    assert.equal(r.overflow, 'ellipsis');
    assert.ok(r.label.includes(name));
    assert.ok(r.h <= 20 && r.scroll <= r.client);
  } finally {
    await page.close();
  }
});

test('status row: nothing known shows nothing; each part appears alone; a detached HEAD says so; the pull request state is in its name', { skip }, async () => {
  const { page } = await open(600, { session: { tasks: 0, ctx: null, agents: 0 }, git: GIT({ branch: null, pr: null }) });
  try {
    assert.equal((await probe(page)).hidden, true, 'no branch and no PR: no row');
    await page.post(GIT({ pr: null, branch: { name: 'ab12ab1', detached: true } }));
    let s = await probe(page);
    assert.deepEqual(s.kids.map((k) => k.id), ['cmp-branch']);
    assert.ok((await page.evaluate("document.getElementById('cmp-branch').getAttribute('aria-label')")).startsWith('Detached HEAD at ab12ab1'));
    await page.post(GIT({ branch: null, pr: { number: 7, state: 'MERGED' } }));
    s = await probe(page);
    assert.deepEqual(s.kids.map((k) => k.id), ['cmp-pr']);
    assert.ok((await page.evaluate("document.getElementById('cmp-pr').getAttribute('aria-label')")).includes('merged'));
    await page.post(GIT({ branch: { name: '<img src=x onerror=alert(1)>', detached: false }, pr: null }));
    assert.equal(await page.evaluate("document.querySelectorAll('#cmp-status img').length"), 0, 'a branch name is text, never markup');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('status row: clicks post the actions (copy the branch, open the pull request)', { skip }, async () => {
  const { page, sent } = await open(600);
  try {
    await page.evaluate("document.getElementById('cmp-branch').click(), document.getElementById('cmp-pr').click(), true");
    await page.frames();
    assert.deepEqual(sent.filter((m) => m.type === 'composer.git').map((m) => m.action), ['copy', 'pr']);
    assert.equal(await page.evaluate("['cmp-branch','cmp-pr'].every((id) => document.getElementById(id).tagName === 'BUTTON')"), true, 'reachable by keyboard');
  } finally {
    await page.close();
  }
});

for (const width of [320, 400, 600]) {
  test(`agents at ${width} px: only the footer chip, with its count; no list above the text; the click asks the host to open the agents view`, { skip }, async () => {
    const { page, sent } = await open(width, { session: { agents: 17 } });
    try {
      const r = await page.evaluate(`(() => { const chip = document.getElementById('cmp-agents'); const b = chip.getBoundingClientRect(); const box = document.getElementById('cmp-box').getBoundingClientRect();
        return { hidden: chip.hidden, label: document.getElementById('cmp-agents-label').textContent, inFooter: document.getElementById('cmp-footer').contains(chip), list: document.querySelectorAll('.cmp-alist, .cmp-agent-row').length, inside: b.right <= box.right + 0.5 && b.left >= box.left - 0.5, tag: chip.tagName }; })()`);
      assert.deepEqual([r.hidden, r.label, r.inFooter, r.list, r.inside, r.tag], [false, '17 agents', true, 0, true, 'BUTTON']);
      await page.evaluate("document.getElementById('cmp-agents').click(), true");
      await page.frames();
      assert.deepEqual(sent.filter((m) => m.type === 'composer.command').map((m) => m.id), ['agents']);
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  });
}

test('a message of the wrong shape changes nothing', { skip }, async () => {
  const { page } = await open(600);
  try {
    await page.post({ type: 'composer.git', branch: 5, pr: 'x' });
    assert.equal((await probe(page)).kids.some((k) => k.id === 'cmp-branch'), false);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

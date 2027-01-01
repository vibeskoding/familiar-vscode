'use strict';
// The session folder and its git tags in the header (owner, 2026-12-22), in a real browser at 320, 400, 600 and 900 px: the folder home-relative with its parent
// muted and its last name strong, the tags after it (branch or short sha, linked worktree, pull request), what drops at 400 px and below, nothing overlapping the
// buttons, a long or Unicode name cut with an ellipsis, a click naming an action, and no branch in the composer. Skipped, with the reason, when no Chrome is found.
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
  server = await browser.startServer({ composer: true, cards: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

const DIR = { parent: '~/Developer/vibeskoding/', name: 'familiar-vscode', full: '/home/u/Developer/vibeskoding/familiar-vscode' };
const GIT = { branch: { name: 'feat/header-dir-git', detached: false }, tree: 'header-wt', pr: { number: 123, state: 'open' } };
const DIFF = { added: '+431', removed: '−1', aria: 'a', tip: 't' };

async function open(width, { dir = DIR, git = GIT, diff = DIFF, approvals = true } = {}) {
  const sent = [];
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  page.onMessage = (m) => sent.push(m);
  await browser.load(page);
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post({ type: 'init', state: { title: 'Fix parser crash' }, diff, controls: { addDir: 'enabled', newChat: 'enabled' } });
  await page.post({ type: 'composer.session', ...composerSession({ effort: 'high' }) });
  if (approvals) await page.post({ type: 'card.approvals', state: 'watching', route: 'hook', keys: true });
  await page.post({ type: 'header.dir', dir });
  await page.post({ type: 'header.git', ...git });
  await page.frames();
  return { page, sent };
}

const rect = (page, selector) => page.evaluate(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); const s = getComputedStyle(n); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, none: n.hidden || s.display === 'none', colour: s.color, weight: s.fontWeight, size: s.fontSize, text: n.textContent.trim() }; })()`);
const near = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} is not within ${tolerance} of ${expected}`);

/** The left edge of the first header item that follows the git tags (context text, task list, pill, add-folder...), which nothing may overlap. */
const NEXT = `(() => { const tags = document.getElementById('gtags'); for (let n = tags.nextElementSibling; n; n = n.nextElementSibling) { if (n.hidden || getComputedStyle(n).display === 'none' || n.id === 'title') continue; return n.getBoundingClientRect().left; } return null; })()`;

for (const width of [320, 400, 600, 900]) {
  test(`${width} px: the folder on the column's left edge (14 px, parent muted, name strong), the tags after it, nothing over the buttons, the title not drawn`, { skip }, async () => {
    const { page } = await open(width);
    try {
      const dir = await rect(page, '#dir');
      const parent = await rect(page, '#dir-parent');
      const name = await rect(page, '#dir-name');
      const inner = await rect(page, '.header-inner');
      const tags = await rect(page, '#gtags');
      assert.equal(dir.none, false);
      near(dir.left, inner.left, 0.5, 'the folder on the column left edge');
      assert.equal(dir.size, '14px');
      assert.equal(name.weight, '600');
      assert.equal(parent.weight, '400');
      assert.notEqual(parent.colour, name.colour, 'the parent is muted against the name');
      assert.equal(parent.colour, 'rgb(152, 152, 153)');
      assert.equal(name.colour, 'rgb(214, 214, 214)');
      assert.ok(dir.right <= tags.left + 0.5, 'the tags come after the folder');
      const tight = await page.evaluate("document.getElementById('header').hasAttribute('data-tight')");
      near(tags.left - dir.right, tight ? 1 : 8, 0.6, 'folder to tags (1 in the tight header)');
      const next = await page.evaluate(NEXT);
      assert.ok(tags.right <= next + 0.5, `the tags (${tags.right}) stay left of the next header item (${next})`);
      const title = await rect(page, '#title');
      assert.equal(title.size, '0px', 'the title is not drawn');
      assert.equal(await page.evaluate("document.getElementById('title').textContent"), 'Fix parser crash', 'but it stays for the host and assistive technology');
      assert.equal(await page.evaluate("document.getElementById('panel').getAttribute('aria-label')"), 'Fix parser crash');
      assert.equal(await page.evaluate("document.getElementById('dir').title"), DIR.full, 'the tooltip is the absolute path');
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true);
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  });

  test(`${width} px: the left group reads folder, wtree, branch, diff, pull request; the right group todo, decisions, wide chat (only above 770 px), bookmark, history, approvals, new chat, menu; the diff stays`, { skip }, async () => {
    const { page } = await open(width);
    try {
      await page.evaluate("document.getElementById('todo').hidden = false, document.getElementById('decisions').hidden = false, true");
      await page.frames();
      const shown = await page.evaluate("[...document.querySelectorAll('#dir, #gtags > *, .header-inner > .icon-button, .header-inner .actions > button')].filter((n) => !n.hidden && getComputedStyle(n).display !== 'none').map((n) => [n.id, n.getBoundingClientRect().left, n.getBoundingClientRect().right])");
      const order = ['dir', 'gt-wt', 'gt-branch', 'pill', 'gt-pr', 'todo', 'decisions', 'wide', 'bookmark', 'history', 'approvals', 'new-chat', 'session-menu-button'];
      assert.deepEqual(shown.map((s) => s[0]), order.filter((id) => shown.some((s) => s[0] === id)), 'order');
      for (let i = 1; i < shown.length; i += 1) assert.ok(shown[i][1] >= shown[i - 1][2] - 0.5, `${shown[i - 1][0]} and ${shown[i][0]} overlap: ${JSON.stringify(shown)}`);
      for (const id of ['dir', 'gt-branch', 'pill', 'approvals', 'session-menu-button']) assert.ok(shown.some((s) => s[0] === id), `${id} shows at ${width}: ${JSON.stringify(shown.map((s) => s[0]))}`);
      const right = shown.at(-1)[2];
      assert.ok(right <= (await page.evaluate("document.querySelector('.header-inner').getBoundingClientRect().right")) + 8.5, 'the last button stays in the header');
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true);
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  });
}

test('a folder that is not a git repository shows the folder only; no tags, no empty box', { skip }, async () => {
  const { page } = await open(600, { git: { branch: null, tree: null, pr: null } });
  try {
    assert.equal((await rect(page, '#dir')).none, false);
    assert.equal(await page.evaluate("[...document.querySelectorAll('#gtags > :not(.pill)')].every((n) => n.hidden)"), true, 'no git tag');
  } finally {
    await page.close();
  }
});

test('no folder known shows neither the folder nor the tags (a new chat with no folder yet); a folder then appears without a reload', { skip }, async () => {
  const { page } = await open(600, { dir: null, git: { branch: null, tree: null, pr: null } });
  try {
    assert.equal((await rect(page, '#dir')).none, true);
    await page.post({ type: 'header.dir', dir: DIR });
    await page.post({ type: 'header.git', ...GIT });
    await page.frames();
    assert.equal((await rect(page, '#dir')).none, false);
    assert.equal((await rect(page, '#gt-branch')).none, false);
  } finally {
    await page.close();
  }
});

test('a detached HEAD shows the short sha; a plain checkout has no worktree tag; a draft pull request is dashed; a live switch updates the tags without a reload', { skip }, async () => {
  const { page } = await open(600, { git: { branch: { name: 'ab12ab1', detached: true }, tree: null, pr: null } });
  try {
    assert.equal((await rect(page, '#gt-branch')).text, 'ab12ab1');
    assert.ok((await page.evaluate("document.getElementById('gt-branch').getAttribute('aria-label')")).startsWith('Detached HEAD at ab12ab1'));
    assert.equal((await rect(page, '#gt-wt')).none, true);
    assert.equal((await rect(page, '#gt-pr')).none, true);
    await page.post({ type: 'header.git', branch: { name: 'main', detached: false }, tree: 'fix-wt', pr: { number: 7, state: 'draft' } });
    await page.frames();
    assert.equal((await rect(page, '#gt-branch')).text, 'main');
    assert.equal((await rect(page, '#gt-wt')).none, false);
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('gt-pr')).borderTopStyle"), 'dashed');
    assert.ok((await page.evaluate("document.getElementById('gt-pr').getAttribute('aria-label')")).startsWith('Pull request #7, draft'));
    await page.post({ type: 'header.git', branch: { name: 'release/1.0', detached: false }, tree: null, pr: { number: 7, state: 'merged' } });
    await page.frames();
    assert.equal((await rect(page, '#gt-branch')).text, 'release/1.0');
    assert.equal(await page.evaluate("document.getElementById('gt-pr').dataset.state"), 'merged');
  } finally {
    await page.close();
  }
});

test('Unicode in the folder and the branch is shown as text, never as markup, and cut with an ellipsis when it does not fit', { skip }, async () => {
  const dir = { parent: '~/日本語/', name: 'プロジェクト-<img src=x onerror=alert(1)>', full: '/home/ü/日本語/プロジェクト-<img src=x onerror=alert(1)>' };
  const { page } = await open(320, { dir, git: { branch: { name: 'funktionen/ünï-日本-<b>x</b>', detached: false }, tree: null, pr: null } });
  try {
    assert.equal(await page.evaluate("document.querySelectorAll('#dir img, #gtags img, #gtags b').length"), 0);
    assert.equal((await rect(page, '#dir-name')).text, dir.name);
    assert.equal((await rect(page, '#gt-branch')).text, 'funktionen/ünï-日本-<b>x</b>');
    const tags = await rect(page, '#gtags');
    assert.ok(tags.right <= (await page.evaluate(NEXT)) + 0.5, 'nothing overlaps the buttons');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('clicks name an action (the host holds the path, the branch and the URL): folder reveal, branch copy, pull request open; all are buttons reachable by keyboard', { skip }, async () => {
  const { page, sent } = await open(900);
  try {
    await page.evaluate("document.getElementById('dir').click(), document.getElementById('gt-branch').click(), document.getElementById('gt-pr').click(), true");
    await page.frames();
    assert.deepEqual(sent.filter((m) => m.type === 'header.act').map((m) => m.action), ['reveal', 'copy', 'pr']);
    assert.equal(JSON.stringify(sent.filter((m) => m.type === 'header.act')).includes('/home/u'), false, 'the page never sends a path');
    const tab = await page.evaluate("['dir', 'gt-branch', 'gt-pr'].map((id) => { const n = document.getElementById(id); return [n.tagName, n.tabIndex, n.disabled]; })");
    assert.deepEqual(tab, [['BUTTON', 0, false], ['BUTTON', 0, false], ['BUTTON', 0, false]]);
  } finally {
    await page.close();
  }
});

test('the composer shows no branch and no pull request: they live in the header only; the git message changes only the header', { skip }, async () => {
  const { page } = await open(600);
  try {
    assert.equal(await page.evaluate("document.querySelectorAll('#cmp-branch, #cmp-pr, #composer-region .gtag').length"), 0, 'no branch element in the composer');
    assert.equal(await page.evaluate("document.getElementById('composer-region').textContent.includes('feat/header-dir-git')"), false);
    assert.equal(await page.evaluate("document.getElementById('header').textContent.includes('feat/header-dir-git')"), true, 'the header carries the branch (regression: the tag must not silently disappear)');
    assert.equal(await page.evaluate("document.getElementById('cmp-status')"), null, 'nothing is left under the box: the status row is gone');
  } finally {
    await page.close();
  }
});

for (const width of [600, 900]) {
  test(`${width} px: a long parent path gives way first: the last name and a short branch are not cut`, { skip }, async () => {
    const dir = { parent: '/home/someone/Developer/a-very-long-organisation/another-long-folder/and-one-more-level/', name: 'app', full: '/x/app' };
    const { page } = await open(width, { dir, git: { branch: { name: 'feat/e2e', detached: false }, tree: null, pr: null } });
    try {
      // Fractions count: a text cut by less than a pixel already draws an ellipsis, which the whole-pixel scrollWidth does not show.
      const cut = await page.evaluate("Object.fromEntries(['dir-parent', 'dir-name', 'gt-branch-text'].map((id) => { const n = document.getElementById(id); const text = document.createRange(); text.selectNodeContents(n); return [id, text.getBoundingClientRect().width - n.getBoundingClientRect().width > 0.02]; }))");
      assert.deepEqual(cut, { 'dir-parent': true, 'dir-name': false, 'gt-branch-text': false });
    } finally {
      await page.close();
    }
  });
}

test('the worktree tag reads "wtree" and names the worktree in its tooltip and accessible name', { skip }, async () => {
  const { page } = await open(900);
  try {
    const wt = await page.evaluate("(() => { const n = document.getElementById('gt-wt'); return [n.textContent.trim(), n.title, n.getAttribute('aria-label')]; })()");
    assert.deepEqual(wt, ['wtree', 'Git worktree header-wt', 'Git worktree header-wt']);
  } finally {
    await page.close();
  }
});

test('each pull request status has its own glyph, a colour, a tint and words in its name', { skip }, async () => {
  const { page } = await open(900);
  try {
    const seen = [];
    for (const [state, words] of [['open', 'open'], ['draft', 'draft'], ['review', 'review required'], ['approved', 'approved'], ['changes', 'changes requested'], ['merged', 'merged'], ['closed', 'closed']]) {
      await page.post({ type: 'header.git', ...GIT, pr: { number: 9, state } });
      await page.frames();
      const m = await page.evaluate("(() => { const n = document.getElementById('gt-pr'); const use = n.querySelector('use').getAttribute('href'); return { use, drawn: Boolean(document.querySelector(use)), colour: getComputedStyle(n.querySelector('.icon')).color, fill: getComputedStyle(n).backgroundColor, name: n.getAttribute('aria-label'), title: n.title, width: n.querySelector('.icon').getBoundingClientRect().width }; })()");
      assert.equal(m.name, `Pull request #9, ${words}. Open in the browser`);
      assert.equal(m.title, m.name);
      assert.ok(m.drawn && m.width > 0, `${state}: the glyph ${m.use} is in the page`);
      assert.notEqual(m.fill, 'rgba(0, 0, 0, 0)', `${state}: tinted`);
      seen.push(m.use);
    }
    assert.equal(new Set(seen).size, 7, `seven glyphs: ${seen}`);
  } finally {
    await page.close();
  }
});

test('the folder, worktree and branch glyphs differ in colour, none is the needs-input blue, and the words stay muted', { skip }, async () => {
  const { page } = await open(900);
  try {
    const c = await page.evaluate("Object.fromEntries(['#dir .icon', '#gt-wt .icon', '#gt-branch .icon', '#gt-branch'].map((s) => [s, getComputedStyle(document.querySelector(s)).color]))");
    assert.equal(new Set([c['#dir .icon'], c['#gt-wt .icon'], c['#gt-branch .icon']]).size, 3, JSON.stringify(c));
    assert.equal(c['#gt-branch'], 'rgb(152, 152, 153)', 'the words keep the muted text colour');
    for (const colour of Object.values(c)) {
      const [r, g, b] = colour.match(/\d+/g).map(Number);
      assert.ok(!(b > r + 60 && b > g + 20 && r < 100), `not blue: ${colour}`);
    }
  } finally {
    await page.close();
  }
});

test('narrowing drops the pull request first, then wtree, and only then cuts the folder name; the diff stays at every width', { skip }, async () => {
  const dir = { parent: '~/Developer/vibeskoding/', name: 'familiar-vscode', full: '/x' };
  const at = [];
  for (const width of [900, 760, 700, 640, 600, 560, 520, 480, 440, 400, 360, 320]) {
    const { page } = await open(width, { dir });
    try {
      at.push({ width, ...(await page.evaluate("(() => { const gone = (id) => getComputedStyle(document.getElementById(id)).display === 'none'; const n = document.getElementById('dir-name'); const r = document.createRange(); r.selectNodeContents(n); return { pr: gone('gt-pr'), wt: gone('gt-wt'), pill: gone('pill'), cut: r.getBoundingClientRect().width - n.getBoundingClientRect().width > 0.02 }; })()")) });
    } finally {
      await page.close();
    }
  }
  const table = JSON.stringify(at);
  for (const row of at) {
    assert.equal(row.pill, false, `the diff stays: ${table}`);
    if (row.wt) assert.equal(row.pr, true, `wtree goes only after the pull request: ${table}`);
    if (row.cut) assert.deepEqual([row.pr, row.wt], [true, true], `the folder name is cut last: ${table}`);
  }
  assert.deepEqual([at[0].pr, at[0].wt, at[0].cut], [false, false, false], `everything fits at 900: ${table}`);
  assert.equal(at.at(-1).pr, true, table);
});

test('the diff shows in a folder that is no git repository', { skip }, async () => {
  const { page } = await open(600, { git: { branch: null, tree: null, pr: null } });
  try {
    assert.equal((await rect(page, '#pill')).none, false);
    assert.equal((await rect(page, '#gt-branch')).none, true);
  } finally {
    await page.close();
  }
});

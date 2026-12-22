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
const GIT = { branch: { name: 'feat/header-dir-git', detached: false }, linked: true, pr: { number: 123, state: 'OPEN', draft: false } };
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
      near(tags.left - dir.right, 8, 0.6, 'folder to tags');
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

  test(`${width} px: the branch tag first, then the worktree, then the pull request #123; at 400 px and below the pull request drops and the worktree keeps its glyph; the branch is cut at 40 % of the header`, { skip }, async () => {
    const { page } = await open(width, { git: { ...GIT, branch: { name: 'feature/a-very-long-branch-name-that-keeps-going-and-going-and-going-and-going', detached: false } } });
    try {
      const [branch, wt, pr] = [await rect(page, '#gt-branch'), await rect(page, '#gt-wt'), await rect(page, '#gt-pr')];
      const inner = await rect(page, '.header-inner');
      assert.equal(branch.none, false);
      assert.ok(branch.width <= inner.width * 0.4 + 0.5, `the branch tag ${branch.width} is at most 40 % of ${inner.width}`);
      assert.equal(await page.evaluate("(() => { const t = document.getElementById('gt-branch-text'); return t.scrollWidth > t.clientWidth && getComputedStyle(t).textOverflow === 'ellipsis'; })()"), true, 'the long branch is cut with an ellipsis');
      for (const tag of [branch, wt, pr].filter((t) => !t.none)) {
        near(tag.height, 23, 0.1, 'a tag is as high as the pill');
        assert.equal(tag.size, '12px');
      }
      if (width <= 400) {
        assert.equal(pr.none, true, 'the pull request drops at 400 px and below');
        assert.equal(await page.evaluate("getComputedStyle(document.querySelector('#gt-wt .gtag-text')).display"), 'none', 'the worktree keeps its glyph only');
      } else {
        assert.equal(pr.none, false);
        assert.equal(pr.text, '#123');
        assert.ok(branch.right <= wt.left && wt.right <= pr.left, 'order: branch, worktree, pull request');
      }
      const tags = await rect(page, '#gtags');
      assert.ok(tags.right <= (await page.evaluate(NEXT)) + 0.5, 'nothing overlaps the buttons');
    } finally {
      await page.close();
    }
  });
}

test('a folder that is not a git repository shows the folder only; no tags, no empty box', { skip }, async () => {
  const { page } = await open(600, { git: { branch: null, linked: false, pr: null } });
  try {
    assert.equal((await rect(page, '#dir')).none, false);
    assert.equal((await rect(page, '#gtags')).none, true);
    assert.equal(await page.evaluate("[...document.querySelectorAll('#gtags > *')].every((n) => n.hidden)"), true);
  } finally {
    await page.close();
  }
});

test('no folder known shows neither the folder nor the tags (a new chat with no folder yet); a folder then appears without a reload', { skip }, async () => {
  const { page } = await open(600, { dir: null, git: { branch: null, linked: false, pr: null } });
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
  const { page } = await open(600, { git: { branch: { name: 'ab12ab1', detached: true }, linked: false, pr: null } });
  try {
    assert.equal((await rect(page, '#gt-branch')).text, 'ab12ab1');
    assert.ok((await page.evaluate("document.getElementById('gt-branch').getAttribute('aria-label')")).startsWith('Detached HEAD at ab12ab1'));
    assert.equal((await rect(page, '#gt-wt')).none, true);
    assert.equal((await rect(page, '#gt-pr')).none, true);
    await page.post({ type: 'header.git', branch: { name: 'main', detached: false }, linked: true, pr: { number: 7, state: 'OPEN', draft: true } });
    await page.frames();
    assert.equal((await rect(page, '#gt-branch')).text, 'main');
    assert.equal((await rect(page, '#gt-wt')).none, false);
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('gt-pr')).borderTopStyle"), 'dashed');
    assert.ok((await page.evaluate("document.getElementById('gt-pr').getAttribute('aria-label')")).startsWith('Draft pull request #7'));
    await page.post({ type: 'header.git', branch: { name: 'release/1.0', detached: false }, linked: false, pr: { number: 7, state: 'MERGED', draft: false } });
    await page.frames();
    assert.equal((await rect(page, '#gt-branch')).text, 'release/1.0');
    assert.equal(await page.evaluate("document.getElementById('gt-pr').dataset.state"), 'MERGED');
  } finally {
    await page.close();
  }
});

test('Unicode in the folder and the branch is shown as text, never as markup, and cut with an ellipsis when it does not fit', { skip }, async () => {
  const dir = { parent: '~/日本語/', name: 'プロジェクト-<img src=x onerror=alert(1)>', full: '/home/ü/日本語/プロジェクト-<img src=x onerror=alert(1)>' };
  const { page } = await open(320, { dir, git: { branch: { name: 'funktionen/ünï-日本-<b>x</b>', detached: false }, linked: false, pr: null } });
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

for (const width of [320, 360, 400, 600]) {
  test(`${width} px, every header button shown (todo, add folder, approvals, decisions and the three vendor ones): nothing overlaps, the folder keeps a place, the branch tag shows from 600 px, nothing scrolls sideways`, { skip }, async () => {
    const { page } = await open(width);
    try {
      await page.evaluate("document.getElementById('todo').hidden = false, document.getElementById('decisions').hidden = false, true");
      await page.frames();
      const m = await page.evaluate(`(() => {
        const box = (n) => n.getBoundingClientRect();
        const shown = [...document.querySelectorAll('.header-inner > :not(.title), .header-inner .actions > button')].filter((n) => !n.classList.contains('actions') && !n.hidden && getComputedStyle(n).display !== 'none');
        const items = shown.map((n) => ({ id: n.id, left: box(n).left, right: box(n).right }));
        return { items, inner: box(document.querySelector('.header-inner')).right, dir: box(document.getElementById('dir')).width, branch: box(document.getElementById('gt-branch')).width, tagsRight: box(document.getElementById('gtags')).right, todoLeft: box(document.getElementById('todo')).left, scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth };
      })()`);
      for (let i = 1; i < m.items.length; i += 1) assert.ok(m.items[i].left >= m.items[i - 1].right - 0.5, `${m.items[i - 1].id} and ${m.items[i].id} overlap: ${JSON.stringify(m.items)}`);
      assert.ok(m.items.at(-1).right <= m.inner + 8.5, 'the last button stays in the header');
      assert.ok(m.dir >= 47.5, `the folder keeps at least 48 px: ${m.dir}`);
      assert.ok(m.tagsRight <= m.todoLeft + 0.5, 'the tags stay left of the buttons');
      assert.equal(m.scroll, true);
      if (width >= 600) assert.ok(m.branch >= 24, `the branch tag shows: ${m.branch}`);
    } finally {
      await page.close();
    }
  });
}

for (const width of [600, 900]) {
  test(`${width} px: a long parent path gives way first: the last name and a short branch are not cut`, { skip }, async () => {
    const dir = { parent: '/home/someone/Developer/a-very-long-organisation/another-long-folder/and-one-more-level/', name: 'app', full: '/x/app' };
    const { page } = await open(width, { dir, git: { branch: { name: 'feat/e2e', detached: false }, linked: false, pr: null } });
    try {
      // Fractions count: a text cut by less than a pixel already draws an ellipsis, which the whole-pixel scrollWidth does not show.
      const cut = await page.evaluate("Object.fromEntries(['dir-parent', 'dir-name', 'gt-branch-text'].map((id) => { const n = document.getElementById(id); const text = document.createRange(); text.selectNodeContents(n); return [id, text.getBoundingClientRect().width - n.getBoundingClientRect().width > 0.02]; }))");
      assert.deepEqual(cut, { 'dir-parent': true, 'dir-name': false, 'gt-branch-text': false });
    } finally {
      await page.close();
    }
  });
}

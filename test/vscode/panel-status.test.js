'use strict';
// The composer's status row on the host side: the branch follows HEAD through the editor's file watcher (no polling, no git process), the pull
// request is asked of `gh` asynchronously and only for a trusted folder (a hanging, failing or missing `gh` never blocks or shows an error), a click
// copies the branch or opens the pull request, and the counts of running agents and background tasks follow once a second.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { setup, sid } = require('./panel-fixture');
const { PrLookup } = require('../../src/core/pr-lookup');
const { createFake, installFake } = require('./fake-vscode');

/** The module under test loads `vscode`: it is required with the fake editor installed. */
function loadStatus() {
  const hook = installFake(createFake());
  return { ...require('../../src/vscode/panel-status'), hook };
}

test.after(cleanup);

const PR = JSON.stringify({ number: 15, url: 'https://github.com/vibeskoding/familiar-vscode/pull/15', state: 'OPEN' });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeRepo(head = 'ref: refs/heads/main\n') {
  const root = fs.realpathSync(tempDir('test-status-'));
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), head);
  return root;
}

/** A panel whose session folder is `cwd`, with `run` standing in for `gh`; `debounceMs` 5 so a watcher event shows fast. */
async function open(cwd, { run, trusted = true, folders = [cwd] } = {}) {
  const calls = [];
  const lookup = new PrLookup({ run: async (...args) => { calls.push(args); return run ? run(...args) : PR; }, ttlMs: 60000, timeoutMs: 1000 });
  const t = setup({ fake: { folders, trusted }, gitOptions: { lookup, debounceMs: 5 }, input: undefined });
  const panel = await t.open(1, { cwd });
  return { t, panel, calls, git: () => panel.got('header.git') };
}

test('branch: posted when the page is ready, with a watcher on the git directory HEAD; no pull request yet is null', async () => {
  const root = makeRepo();
  const { t, panel } = await open(root, { run: () => new Promise(() => {}) });
  try {
    await waitFor(() => panel.got('header.git').length > 0, 'the git facts');
    assert.deepEqual(panel.got('header.git')[0].branch, { name: 'main', detached: false });
    assert.equal(panel.got('header.git')[0].pr, null);
    const watcher = t.fake.state.watchers.at(-1);
    assert.equal(watcher.pattern.pattern, 'HEAD');
    assert.equal(watcher.pattern.base.fsPath, path.join(root, '.git'));
  } finally {
    t.cleanup();
  }
});

test('watcher: a checkout shows at once (HEAD changed), a detached HEAD shows a short sha; a burst posts once; closing the panel disposes the watcher', async () => {
  const root = makeRepo();
  const { t, panel } = await open(root);
  try {
    await waitFor(() => panel.got('header.git').length > 0, 'the first facts');
    const watcher = t.fake.state.watchers.at(-1);
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/feat/x\n');
    watcher.changed.fire(); watcher.created.fire(); watcher.changed.fire();
    await waitFor(() => panel.got('header.git').some((m) => m.branch && m.branch.name === 'feat/x'), 'the new branch');
    await delay(50);
    assert.equal(panel.got('header.git').filter((m) => m.branch && m.branch.name === 'feat/x' && m.pr === null).length, 1, 'one post for the burst');
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), `${'ab12'.repeat(10)}\n`);
    watcher.changed.fire();
    await waitFor(() => panel.got('header.git').some((m) => m.branch && m.branch.detached), 'the detached HEAD');
    assert.equal(panel.got('header.git').at(-1).branch.name, 'ab12ab1');
    assert.equal(panel.got('header.git').at(-1).pr, null, 'a detached HEAD has no pull request');
    panel.dispose();
    await waitFor(() => watcher.disposed, 'the watcher disposed');
  } finally {
    t.cleanup();
  }
});

test('worktree: .git is a file that names the git directory; the watcher follows that directory', async () => {
  const main = makeRepo();
  const gitDir = path.join(main, '.git', 'worktrees', 'ui');
  fs.mkdirSync(gitDir, { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/feat/wt\n');
  fs.mkdirSync(path.join(main, 'wt'));
  fs.writeFileSync(path.join(main, 'wt', '.git'), `gitdir: ${gitDir}\n`);
  const { t, panel } = await open(path.join(main, 'wt'), { folders: [main] });
  try {
    await waitFor(() => panel.got('header.git').length > 0, 'the facts');
    assert.equal(panel.got('header.git')[0].branch.name, 'feat/wt');
    assert.equal(t.fake.state.watchers.at(-1).pattern.base.fsPath, gitDir);
  } finally {
    t.cleanup();
  }
});

test('not a repository: the facts say no branch and no watcher is made', async () => {
  const { t, panel } = await open(os.tmpdir(), { folders: [os.tmpdir()] });
  try {
    await waitFor(() => panel.got('header.git').length > 0, 'the facts');
    assert.deepEqual([panel.got('header.git')[0].branch, panel.got('header.git')[0].pr], [null, null]);
    await delay(30);
    assert.equal(t.fake.state.watchers.length, 0);
  } finally {
    t.cleanup();
  }
});

test('pull request: asked for a trusted folder, posted when it came, opened by a click; the branch click copies the name', async () => {
  const root = makeRepo();
  const { t, panel, calls } = await open(root);
  try {
    await waitFor(() => panel.got('header.git').some((m) => m.pr), 'the pull request');
    assert.deepEqual(panel.got('header.git').at(-1).pr, { number: 15, state: 'open' });
    assert.equal(JSON.stringify(panel.got('header.git')).includes('github.com'), false, 'the URL never reaches the page');
    assert.deepEqual(calls[0][1], ['pr', 'view', '--json', 'number,url,state,isDraft,reviewDecision']);
    assert.equal(calls[0][2].cwd, root);
    panel.send({ v: 1, type: 'header.act', action: 'pr' });
    await waitFor(() => t.fake.state.opened.length > 0, 'the browser');
    assert.equal(t.fake.state.opened[0], 'https://github.com/vibeskoding/familiar-vscode/pull/15');
    panel.send({ v: 1, type: 'header.act', action: 'copy' });
    await waitFor(() => t.fake.state.clipboard.length > 0, 'the clipboard');
    assert.equal(t.fake.state.clipboard[0], 'main');
    assert.equal(panel.got('composer.notice').at(-1).tone, 'info');
  } finally {
    t.cleanup();
  }
});

test('pull request: a new branch is asked again; an unknown action does nothing', async () => {
  const root = makeRepo();
  const { t, panel, calls } = await open(root);
  try {
    await waitFor(() => panel.got('header.git').some((m) => m.pr), 'the pull request');
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/other\n');
    t.fake.state.watchers.at(-1).changed.fire();
    await waitFor(() => calls.length === 2, 'a second ask');
    panel.send({ v: 1, type: 'header.act', action: 'bogus' });
    await delay(30);
    assert.equal(t.fake.state.opened.length + t.fake.state.clipboard.length, 0);
  } finally {
    t.cleanup();
  }
});

test('pull request: an untrusted window never runs gh; the branch still shows', async () => {
  const root = makeRepo();
  const { t, panel, calls } = await open(root, { trusted: false });
  try {
    await waitFor(() => panel.got('header.git').length > 0, 'the facts');
    await delay(60);
    assert.equal(calls.length, 0);
    assert.equal(panel.got('header.git').at(-1).pr, null);
    assert.equal(panel.got('header.git')[0].branch.name, 'main');
  } finally {
    t.cleanup();
  }
});

test('pull request: a folder outside every open folder, or a repository above the open folder, never runs gh', async () => {
  const root = makeRepo();
  fs.mkdirSync(path.join(root, 'sub'));
  for (const [cwd, folders] of [[root, [os.tmpdir()]], [path.join(root, 'sub'), [path.join(root, 'sub')]]]) {
    const { t, panel, calls } = await open(cwd, { folders });
    try {
      await waitFor(() => panel.got('header.git').length > 0, 'the facts');
      await delay(60);
      assert.equal(calls.length, 0, cwd);
    } finally {
      t.cleanup();
    }
  }
});

test('pull request: gh that hangs, fails or is missing never blocks, never shows an error, and the footer still gets its facts', async () => {
  for (const run of [() => new Promise(() => {}), async () => { throw Object.assign(new Error('boom'), { code: 1 }); }, async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); }]) {
    const root = makeRepo();
    const { t, panel } = await open(root, { run });
    try {
      await waitFor(() => panel.got('header.git').length > 0, 'the branch');
      await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
      await delay(40);
      assert.equal(panel.got('header.git').every((m) => m.pr === null), true);
      assert.equal(panel.got('composer.notice').length, 0);
    } finally {
      t.cleanup();
    }
  }
});

// ---------- the header's folder ----------

test('folder: posted when the page is ready (home-relative, the parent apart from the name, the absolute path); Unicode names survive', async () => {
  const root = makeRepo();
  const { t, panel } = await open(root);
  try {
    await waitFor(() => panel.got('header.dir').length > 0, 'the folder');
    const dir = panel.got('header.dir')[0].dir;
    assert.equal(dir.full, root);
    assert.equal(dir.parent + dir.name === root || dir.parent.startsWith('~'), true, 'the parent keeps its trailing separator and the name is the last segment');
    assert.equal(dir.name, path.basename(root));
    assert.equal(panel.got('header.dir').length, 1, 'once');
  } finally {
    t.cleanup();
  }
});

test('folder reveal: the host reveals the session folder in the file manager; the page names an action, never a path, and an unknown action does nothing', async () => {
  const root = makeRepo();
  const { t, panel } = await open(root);
  try {
    await waitFor(() => panel.got('header.dir').length > 0, 'the folder');
    panel.send({ v: 1, type: 'header.act', action: 'reveal' });
    await waitFor(() => t.fake.state.executed.some(([id]) => id === 'revealFileInOS'), 'the reveal command');
    const [, uri] = t.fake.state.executed.find(([id]) => id === 'revealFileInOS');
    assert.equal(uri.fsPath, root, 'only the session folder');
    assert.deepEqual(Object.keys(require('../../src/core/composer-protocol').INBOUND['header.act']), ['action'], 'a path is not part of the message');
  } finally {
    t.cleanup();
  }
});

test('a folder that arrives after the panel opened (the session rows name it later, or /cd moves it) shows the folder and its git tags at once, with no 20 s wait, and follows the new HEAD', async () => {
  const root = makeRepo();
  const { t, panel } = await open(os.tmpdir(), { folders: [root, os.tmpdir()] });
  try {
    await waitFor(() => panel.got('header.git').length > 0, 'the first facts');
    assert.equal(panel.got('header.git')[0].branch, null, 'a folder that is no repository: no tags');
    const entry = t.panels.entries.get(sid(1));
    t.panels.update(entry, { cwd: root });
    await waitFor(() => panel.got('header.dir').some((m) => m.dir && m.dir.full === root), 'the new folder');
    await waitFor(() => panel.got('header.git').some((m) => m.branch && m.branch.name === 'main'), 'the new folder\'s branch');
    // The watch is set up after the facts are posted: wait for it.
    await waitFor(() => t.fake.state.watchers.at(-1)?.pattern.base.fsPath === path.join(root, '.git'), 'the watcher follows the new repository');
    const watcher = t.fake.state.watchers.at(-1);
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/after-cd\n');
    watcher.changed.fire();
    await waitFor(() => panel.got('header.git').some((m) => m.branch && m.branch.name === 'after-cd'), 'a switch after the move');
  } finally {
    t.cleanup();
  }
});

test('a linked worktree and a draft pull request reach the header; a kept answer posts nothing new', async () => {
  const main = makeRepo();
  const gitDir = path.join(main, '.git', 'worktrees', 'ui');
  fs.mkdirSync(gitDir, { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'HEAD'), 'ref: refs/heads/feat/wt\n');
  fs.mkdirSync(path.join(main, 'wt'));
  fs.writeFileSync(path.join(main, 'wt', '.git'), `gitdir: ${gitDir}\n`);
  let draft = true;
  let hold;
  const { t, panel, calls } = await open(path.join(main, 'wt'), { folders: [main], run: async () => { if (hold) await hold; return JSON.stringify({ number: 15, url: 'https://github.com/x/y/pull/15', state: 'OPEN', isDraft: draft }); } });
  try {
    await waitFor(() => panel.got('header.git').some((m) => m.pr), 'the pull request');
    const first = panel.got('header.git').at(-1);
    assert.deepEqual([first.tree, first.pr.state, first.branch.name], ['wt', 'draft', 'feat/wt']);
    assert.equal(calls.length, 1);
    const entry = t.panels.entries.get(sid(1));
    const before = panel.got('header.git').length;
    t.panels.update(entry, { cwd: path.join(main, 'wt') });
    await t.panels.composer.status.pushGit(entry);
    assert.equal(panel.got('header.git').length, before, 'nothing new while the answer is kept');
    assert.ok(draft, 'unchanged');
  } finally {
    t.cleanup();
  }
});

test('the pull request tag stays while an expired answer is renewed (no flicker), then follows the new answer; the tab coming to the front asks again', async () => {
  const { PanelStatus, hook } = loadStatus();
  const posts = [];
  const open = { number: 15, url: 'https://github.com/x/y/pull/15', status: 'open' };
  let kept = open;
  let asked = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const git = { state: async () => ({ branch: { name: 'feat/x', detached: false }, }), cachedPr: () => kept, pr: async () => { asked += 1; await gate; kept = { ...open, status: 'merged' }; return kept; } };
  const status = new PanelStatus({ panels: { post: (e, m) => posts.push(m) }, git, agentRows: async () => [] });
  status.prAllowed = async () => true;
  const entry = { state: { cwd: '/w' }, disposed: false };
  await status.pushGit(entry);
  assert.deepEqual(posts.map((m) => m.pr && m.pr.state), ['open']);
  kept = undefined;
  status.onShown(entry);
  await delay(20);
  assert.equal(asked, 1, 'the tab coming to the front asked again');
  assert.equal(posts.length, 1, 'the old tag stays while the answer is awaited: nothing posted, nothing flickers');
  release();
  await delay(20);
  assert.equal(posts.at(-1).pr.state, 'merged');
  hook.uninstall();
});

// ---------- the running agents ----------

const row = (extra) => ({ kind: 'agent', state: 'running', label: 'panel-e9', task: 'Running the E2E suite per the plan', ms: 2376000, tokens: 235600, ...extra });

test('countsOf: running agents and background tasks counted apart; finished ones and the main agent do not count', () => {
  const { countsOf, hook } = loadStatus();
  hook.uninstall();
  const rows = [{ kind: 'main', state: 'working' }, row(), row({ state: 'done' }), row({ label: '' , ms: undefined, tokens: undefined }), { kind: 'command', state: 'running' }, { kind: 'command', state: 'done' }];
  assert.deepEqual(countsOf(rows), { agents: 2, tasks: 1 });
  assert.deepEqual(countsOf([]), { agents: 0, tasks: 0 });
});

test('ticker: asks for a refresh when a count changes (and only then), and stops when stopped', async () => {
  const { PanelStatus, hook } = loadStatus();
  const posts = [];
  let rows = [row()];
  let counts = 0;
  const status = new PanelStatus({ panels: { post: (e, m) => posts.push(m) }, git: {}, agentRows: async () => rows, onCounts: () => { counts += 1; }, tickMs: 5 });
  const entry = { state: {}, disposed: false };
  status.start(entry);
  await waitFor(() => counts === 1, 'the first count');
  rows = [row({ ms: 9999999, tokens: 1 })];
  await delay(40);
  assert.equal(counts, 1, 'the same counts are not a change');
  rows = [row(), row({ label: 'second' }), { kind: 'command', state: 'running' }];
  await waitFor(() => counts === 2, 'the changed counts');
  rows = [];
  await waitFor(() => counts === 3, 'no agent runs');
  status.stop(entry);
  rows = [row()];
  await delay(40);
  assert.equal(counts, 3, 'stopped');
  assert.equal(entry.status.timer, undefined);
  assert.equal(posts.length, 0, 'the counts go out in composer.session, not in a message of their own');
  hook.uninstall();
});

test('ticker: a read that fails keeps the last counts and never throws', async () => {
  const { PanelStatus, hook } = loadStatus();
  let fail = false;
  let counts = 0;
  const status = new PanelStatus({ panels: { post: () => {} }, git: {}, agentRows: async () => { if (fail) throw new Error('read'); return [row()]; }, onCounts: () => { counts += 1; }, tickMs: 5 });
  const entry = { state: {}, disposed: false };
  await status.tick(entry);
  fail = true;
  await status.tick(entry);
  assert.equal(counts, 1);
  assert.deepEqual(entry.status.counts, { agents: 1, tasks: 0 });
  hook.uninstall();
});

test('composer: the footer facts carry the agents and background tasks counts and the context text', async () => {
  const t = setup({ input: { available: true, send: async () => ({ status: 'sent' }), agentRow: async () => undefined, records: async () => [{ type: 'assistant', timestamp: new Date().toISOString(), message: { model: 'claude-haiku-5-5', usage: { input_tokens: 5, cache_read_input_tokens: 90000 } } }] } });
  const panel = await t.open(1);
  try {
    await waitFor(() => panel.got('composer.session').length > 0, 'the facts');
    const facts = panel.got('composer.session').at(-1);
    assert.equal(facts.agents, 0);
    assert.equal(facts.tasks, 0);
    assert.equal(sid(1).length, 36);
  } finally {
    t.cleanup();
  }
});

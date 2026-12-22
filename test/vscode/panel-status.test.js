'use strict';
// The composer's status row on the host side: the branch follows HEAD through the editor's file watcher (no polling, no git process), the pull
// request is asked of `gh` asynchronously and only for a trusted folder (a hanging, failing or missing `gh` never blocks or shows an error), a click
// copies the branch or opens the pull request, and the running agents are listed once a second with only the changed figures posted.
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
  return { t, panel, calls, git: () => panel.got('composer.git') };
}

test('branch: posted when the page is ready, with a watcher on the git directory HEAD; no pull request yet is null', async () => {
  const root = makeRepo();
  const { t, panel } = await open(root, { run: () => new Promise(() => {}) });
  try {
    await waitFor(() => panel.got('composer.git').length > 0, 'the git facts');
    assert.deepEqual(panel.got('composer.git')[0].branch, { name: 'main', detached: false });
    assert.equal(panel.got('composer.git')[0].pr, null);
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
    await waitFor(() => panel.got('composer.git').length > 0, 'the first facts');
    const watcher = t.fake.state.watchers.at(-1);
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/feat/x\n');
    watcher.changed.fire(); watcher.created.fire(); watcher.changed.fire();
    await waitFor(() => panel.got('composer.git').some((m) => m.branch && m.branch.name === 'feat/x'), 'the new branch');
    await delay(50);
    assert.equal(panel.got('composer.git').filter((m) => m.branch && m.branch.name === 'feat/x' && m.pr === null).length, 1, 'one post for the burst');
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), `${'ab12'.repeat(10)}\n`);
    watcher.changed.fire();
    await waitFor(() => panel.got('composer.git').some((m) => m.branch && m.branch.detached), 'the detached HEAD');
    assert.equal(panel.got('composer.git').at(-1).branch.name, 'ab12ab1');
    assert.equal(panel.got('composer.git').at(-1).pr, null, 'a detached HEAD has no pull request');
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
    await waitFor(() => panel.got('composer.git').length > 0, 'the facts');
    assert.equal(panel.got('composer.git')[0].branch.name, 'feat/wt');
    assert.equal(t.fake.state.watchers.at(-1).pattern.base.fsPath, gitDir);
  } finally {
    t.cleanup();
  }
});

test('not a repository: the facts say no branch and no watcher is made', async () => {
  const { t, panel } = await open(os.tmpdir(), { folders: [os.tmpdir()] });
  try {
    await waitFor(() => panel.got('composer.git').length > 0, 'the facts');
    assert.deepEqual([panel.got('composer.git')[0].branch, panel.got('composer.git')[0].pr], [null, null]);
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
    await waitFor(() => panel.got('composer.git').some((m) => m.pr), 'the pull request');
    assert.deepEqual(panel.got('composer.git').at(-1).pr, { number: 15, state: 'OPEN' });
    assert.equal(JSON.stringify(panel.got('composer.git')).includes('github.com'), false, 'the URL never reaches the page');
    assert.deepEqual(calls[0][1], ['pr', 'view', '--json', 'number,url,state']);
    assert.equal(calls[0][2].cwd, root);
    panel.send({ v: 1, type: 'composer.git', action: 'pr' });
    await waitFor(() => t.fake.state.opened.length > 0, 'the browser');
    assert.equal(t.fake.state.opened[0], 'https://github.com/vibeskoding/familiar-vscode/pull/15');
    panel.send({ v: 1, type: 'composer.git', action: 'copy' });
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
    await waitFor(() => panel.got('composer.git').some((m) => m.pr), 'the pull request');
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/other\n');
    t.fake.state.watchers.at(-1).changed.fire();
    await waitFor(() => calls.length === 2, 'a second ask');
    panel.send({ v: 1, type: 'composer.git', action: 'bogus' });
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
    await waitFor(() => panel.got('composer.git').length > 0, 'the facts');
    await delay(60);
    assert.equal(calls.length, 0);
    assert.equal(panel.got('composer.git').at(-1).pr, null);
    assert.equal(panel.got('composer.git')[0].branch.name, 'main');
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
      await waitFor(() => panel.got('composer.git').length > 0, 'the facts');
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
      await waitFor(() => panel.got('composer.git').length > 0, 'the branch');
      await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
      await delay(40);
      assert.equal(panel.got('composer.git').every((m) => m.pr === null), true);
      assert.equal(panel.got('composer.notice').length, 0);
    } finally {
      t.cleanup();
    }
  }
});

// ---------- the running agents ----------

const row = (extra) => ({ kind: 'agent', state: 'running', label: 'panel-e9', task: 'Running the E2E suite per the plan', ms: 2376000, tokens: 235600, ...extra });

test('countsOf and listOf: running agents and background tasks counted apart; only running agents listed, tally formatted, no limit', () => {
  const { countsOf, listOf, hook } = loadStatus();
  hook.uninstall();
  const rows = [{ kind: 'main', state: 'working' }, row(), row({ state: 'done' }), row({ label: '' , ms: undefined, tokens: undefined }), { kind: 'command', state: 'running' }, { kind: 'command', state: 'done' }];
  assert.deepEqual(countsOf(rows), { agents: 2, tasks: 1 });
  const list = listOf(rows);
  assert.deepEqual(list[0], { name: 'panel-e9', task: 'Running the E2E suite per the plan', ms: 2376000, tally: '235.6k' });
  assert.deepEqual(list[1], { name: 'agent', task: 'Running the E2E suite per the plan' });
  assert.equal(listOf(Array.from({ length: 500 }, () => row())).length, 500);
  assert.deepEqual(countsOf([]), { agents: 0, tasks: 0 });
});

test('ticker: posts the list when it changes (not for the elapsed time alone), asks for a refresh when a count changes, stops when stopped', async () => {
  const { PanelStatus, hook } = loadStatus();
  const posts = [];
  let rows = [row()];
  let counts = 0;
  const status = new PanelStatus({ panels: { post: (e, m) => posts.push(m) }, git: {}, agentRows: async () => rows, onCounts: () => { counts += 1; }, tickMs: 5 });
  const entry = { state: {}, disposed: false };
  status.start(entry);
  await waitFor(() => posts.length > 0, 'the first list');
  rows = [row({ ms: 9999999 })];
  await delay(40);
  assert.equal(posts.length, 1, 'the elapsed time alone is not a change');
  rows = [row({ tokens: 300000 }), row({ label: 'second' })];
  await waitFor(() => posts.length === 2, 'the changed list');
  assert.equal(posts[1].rows.length, 2);
  await waitFor(() => counts >= 1, 'the count change');
  rows = [];
  await waitFor(() => posts.length === 3 && posts[2].rows.length === 0, 'the empty list');
  status.stop(entry);
  const before = posts.length;
  rows = [row()];
  await delay(40);
  assert.equal(posts.length, before, 'stopped');
  assert.equal(entry.status.timer, undefined);
  hook.uninstall();
});

test('ticker: a read that fails keeps the last facts and never throws', async () => {
  const { PanelStatus, hook } = loadStatus();
  let fail = false;
  const posts = [];
  const status = new PanelStatus({ panels: { post: (e, m) => posts.push(m) }, git: {}, agentRows: async () => { if (fail) throw new Error('read'); return [row()]; }, tickMs: 5 });
  const entry = { state: {}, disposed: false };
  await status.tick(entry);
  fail = true;
  await status.tick(entry);
  assert.equal(posts.length, 1);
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
    assert.equal(facts.ctx, '90k/200k 45%');
    assert.equal(sid(1).length, 36);
  } finally {
    t.cleanup();
  }
});

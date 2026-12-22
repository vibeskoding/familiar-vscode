'use strict';
// The owner's case: a session launched in a folder that is no git repository does a `cd` into one. The agent view keeps naming the launch folder; the
// header folder, its git tags and the folder the page's paths are shown against follow the transcript, within a second, and the job's folder stays
// the one the session is looked up by.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { waitFor } = require('./harness');
const { cleanup, tempDir, writeJsonl } = require('../core/helpers');
const { setup, sid } = require('./panel-fixture');
const { PrLookup } = require('../../src/core/pr-lookup');

test.after(cleanup);

const SHA = 'ab12'.repeat(10);
const record = (cwd, text) => ({ type: 'assistant', timestamp: new Date().toISOString(), cwd, sessionId: sid(1), uuid: `u-${text}`, message: { role: 'assistant', content: [{ type: 'text', text }] } });

/** A launch folder that is no repository (a broken `.git` stops the walk up to this checkout's own), with a repository in it on a detached HEAD. */
function folders() {
  const launch = fs.realpathSync(tempDir('test-launch-'));
  fs.writeFileSync(path.join(launch, '.git'), 'not a gitdir line');
  const repo = path.join(launch, 'app');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), `${SHA}\n`);
  fs.writeFileSync(path.join(repo, 'README.md'), 'x');
  fs.writeFileSync(path.join(launch, 'NOTES.md'), 'x');
  return { launch, repo };
}

test('a cd into a repository shows the folder and the short sha within 1 s; a path written before the cd still opens; a job move drops the old records', async () => {
  const { launch, repo } = folders();
  const configDir = path.join(tempDir('test-cur-config-'), 'claude');
  const file = path.join(configDir, 'projects', launch.replace(/[^A-Za-z0-9]/g, '-'), `${sid(1)}.jsonl`);
  writeJsonl(file, [record(launch, 'start')]);
  const lookup = new PrLookup({ run: async () => { throw new Error('no gh'); } });
  const t = setup({ configDir, fake: { folders: [launch] }, gitOptions: { lookup, debounceMs: 5 } });
  const panel = await t.open(1, { cwd: launch });
  try {
    await waitFor(() => panel.got('transcript.init').length > 0, 'the transcript');
    await waitFor(() => panel.got('header.dir').some((m) => m.dir && m.dir.full === launch), 'the launch folder');
    await waitFor(() => panel.got('header.git').length > 0, 'the first git facts');
    assert.equal(panel.got('header.git').at(-1).branch, null, 'no repository: no tags');

    const moved = Date.now();
    fs.appendFileSync(file, `${JSON.stringify(record(repo, 'after cd'))}\n`);
    await waitFor(() => panel.got('header.dir').at(-1).dir.full === repo, 'the new folder', 1000);
    await waitFor(() => panel.got('header.git').at(-1).branch, 'the tags', 1000);
    assert.ok(Date.now() - moved < 1000, `shown in ${Date.now() - moved} ms`);
    assert.deepEqual(panel.got('header.git').at(-1).branch, { name: SHA.slice(0, 7), detached: true });
    assert.equal(panel.got('file.paths').at(-1).cwd, repo, 'paths are shown against the current folder');
    const entry = t.panels.entries.get(sid(1));
    assert.equal(entry.state.cwd, launch, 'the job folder, which finds the transcript, is unchanged');

    panel.send({ v: 1, type: 'file.stat', path: 'README.md' });
    panel.send({ v: 1, type: 'file.stat', path: 'NOTES.md' });
    await waitFor(() => panel.got('file.stat').length === 2, 'the two answers');
    assert.deepEqual(panel.got('file.stat').map((m) => [m.path, m.state]).sort(), [['NOTES.md', 'exists'], ['README.md', 'exists']], 'relative to the current folder, else to the job folder');

    panel.send({ v: 1, type: 'header.act', action: 'reveal' });
    await waitFor(() => t.fake.state.executed.some(([id]) => id === 'revealFileInOS'), 'the reveal');
    assert.equal(t.fake.state.executed.find(([id]) => id === 'revealFileInOS')[1].fsPath, repo);

    // A sub-agent in another folder does not move the header.
    fs.appendFileSync(file, `${JSON.stringify({ ...record(launch, 'side'), isSidechain: true })}\n${JSON.stringify(record(repo, 'still here'))}\n`);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(panel.got('header.dir').at(-1).dir.full, repo);

    // The folder is removed (a worktree that was cleaned up): the job's folder stands again at the next record.
    const gone = path.join(launch, 'worktree');
    fs.mkdirSync(gone);
    fs.appendFileSync(file, `${JSON.stringify(record(gone, 'in worktree'))}\n`);
    await waitFor(() => panel.got('header.dir').at(-1).dir.full === gone, 'the worktree', 1000);
    fs.rmdirSync(gone);
    fs.appendFileSync(file, `${JSON.stringify(record(gone, 'after removal'))}\n`);
    await waitFor(() => panel.got('header.dir').at(-1).dir.full === launch, 'the job folder again', 1000);
    fs.appendFileSync(file, `${JSON.stringify(record(repo, 'back'))}\n`);
    await waitFor(() => panel.got('header.dir').at(-1).dir.full === repo, 'the repository again', 1000);

    // The job itself is moved (/cd): its new folder wins over the older records.
    const other = fs.realpathSync(tempDir('test-moved-'));
    await new Promise((r) => setTimeout(r, 5));
    t.panels.update(entry, { cwd: other });
    await t.panels.followFolder(entry);
    assert.equal(panel.got('header.dir').at(-1).dir.full, other);
  } finally {
    t.cleanup();
  }
});

test('security: a transcript folder on a network share is never looked at, and the job folder stands', async (t) => {
  const { launch } = folders();
  const configDir = path.join(tempDir('test-cur-unc-'), 'claude');
  const file = path.join(configDir, 'projects', launch.replace(/[^A-Za-z0-9]/g, '-'), `${sid(1)}.jsonl`);
  writeJsonl(file, [record(launch, 'start')]);
  const looked = [];
  const stat = fs.promises.stat.bind(fs.promises);
  t.mock.method(fs.promises, 'stat', (target, ...rest) => { looked.push(String(target)); return stat(target, ...rest); });
  const fixture = setup({ configDir, fake: { folders: [launch] } });
  const panel = await fixture.open(1, { cwd: launch });
  try {
    await waitFor(() => panel.got('transcript.init').length > 0, 'the transcript');
    fs.appendFileSync(file, `${JSON.stringify(record('//evil.invalid/share', 'cd'))}\n`);
    // The panel follows the file by itself; asked once more here so the record is read for sure.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await fixture.panels.followFolder(fixture.panels.entries.get(sid(1)));
    assert.deepEqual(looked.filter((target) => target.includes('evil.invalid')), []);
    assert.equal(panel.got('file.paths').at(-1).cwd, launch);
  } finally {
    fixture.cleanup();
  }
});

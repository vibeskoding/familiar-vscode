'use strict';
// A background job's scratch files (jobs/<id>/tmp) are moved to Familiar's trash before `claude rm` erases the job's folder,
// and Restore Deleted Session… brings them back. `remove` stands in for `claude rm`: it erases the folder like the CLI does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const trash = require('../../src/core/trash');
const h = require('./helpers');

test.after(h.cleanup);

const SID = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';
const JOB = 'ab12cd34';
const NOW = Date.UTC(2026, 11, 25, 6, 30, 0);
const CWD = path.join(h.REPO, 'work', 'repo');

/** A config folder with job JOB (state naming SID unless `state` says otherwise; null: no state file) and the given files below its tmp folder. */
function jobWith(files = {}, { state = { sessionId: SID, cwd: CWD, name: 'Fix ünï bug', state: 'done', bgIsolation: 'none' } } = {}) {
  const cfg = h.tempDir();
  const jobDir = path.join(cfg, 'jobs', JOB);
  fs.mkdirSync(jobDir, { recursive: true });
  if (state) fs.writeFileSync(path.join(jobDir, 'state.json'), JSON.stringify(state));
  for (const [rel, body] of Object.entries(files)) {
    const file = path.join(jobDir, 'tmp', ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }
  return { cfg, jobDir, tmp: path.join(jobDir, 'tmp') };
}

/** What the CLI's rm does to the job's folder (CLI 2.1.357): erases it, tmp/ included. */
const eraser = (jobDir, calls = []) => async () => {
  calls.push('rm');
  await fs.promises.rm(jobDir, { recursive: true, force: true });
  return `removed ${JOB}\n`;
};

const trashNames = (cfg) => (fs.existsSync(path.join(cfg, 'trash')) ? fs.readdirSync(path.join(cfg, 'trash')) : []);

test('keepJobScratch: tmp with files moves into a trash entry whose one item is the job folder, and restore puts it back', async () => {
  const g = jobWith({ 'out.txt': 'result', 'nested/ü 文件.md': 'deep' });
  const kept = await trash.keepJobScratch({ configDir: g.cfg, jobId: JOB, now: NOW });
  assert.ok(kept, 'an entry');
  assert.equal(fs.existsSync(g.tmp), false, 'tmp left the job folder');
  assert.ok(fs.existsSync(path.join(g.jobDir, 'state.json')), 'nothing else of the job moved');
  assert.equal(fs.readFileSync(path.join(kept.trashDir, 'jobs', JOB, 'tmp', 'nested', 'ü 文件.md'), 'utf8'), 'deep');
  const [entry] = await trash.listTrash({ configDir: g.cfg });
  assert.equal(entry.sessionId, SID);
  assert.equal(entry.cwd, CWD);
  assert.equal(entry.title, `Fix ünï bug (scratch files of job ${JOB})`);
  assert.deepEqual(entry.items, [{ kind: 'job', rel: `jobs/${JOB}` }], 'a v1 manifest with a kind of the closed set');
  await fs.promises.rm(g.jobDir, { recursive: true, force: true }); // what claude rm does next
  assert.deepEqual(await trash.restore(entry, { configDir: g.cfg }), { restored: 1, items: entry.items });
  assert.equal(fs.readFileSync(path.join(g.tmp, 'out.txt'), 'utf8'), 'result');
  assert.equal(fs.readFileSync(path.join(g.tmp, 'nested', 'ü 文件.md'), 'utf8'), 'deep');
  assert.deepEqual(await trash.listTrash({ configDir: g.cfg }), [], 'restored entries are no longer listed');
});

test('keepJobScratch: nothing to keep (no job folder, no tmp, an empty tmp) changes nothing and makes no trash entry', async () => {
  const none = jobWith();
  assert.equal(await trash.keepJobScratch({ configDir: none.cfg, jobId: JOB, now: NOW }), undefined, 'no tmp');
  const empty = jobWith();
  fs.mkdirSync(empty.tmp);
  assert.equal(await trash.keepJobScratch({ configDir: empty.cfg, jobId: JOB, now: NOW }), undefined, 'an empty tmp');
  assert.ok(fs.statSync(empty.tmp).isDirectory(), 'the empty tmp stays where it is');
  const gone = h.tempDir();
  assert.equal(await trash.keepJobScratch({ configDir: gone, jobId: JOB, now: NOW }), undefined, 'no job folder');
  for (const cfg of [none.cfg, empty.cfg, gone]) assert.deepEqual(trashNames(cfg), [], 'no trash folder at all');
});

test('keepJobScratch: one file is enough (limit 0 + 1); a hidden file counts', async () => {
  const g = jobWith({ '.hidden': '' });
  const kept = await trash.keepJobScratch({ configDir: g.cfg, jobId: JOB, now: NOW });
  assert.ok(kept);
  assert.equal(fs.readFileSync(path.join(kept.trashDir, 'jobs', JOB, 'tmp', '.hidden'), 'utf8'), '');
});

test('keepJobScratch refuses invalid input before touching anything', async () => {
  const g = jobWith({ 'a.txt': 'a' });
  await assert.rejects(trash.keepJobScratch({ configDir: g.cfg, jobId: '../x', now: NOW }), /Not a valid job id/);
  await assert.rejects(trash.keepJobScratch({ configDir: 'relative', jobId: JOB, now: NOW }), /absolute/);
  assert.ok(fs.existsSync(path.join(g.tmp, 'a.txt')));
});

// Independent review F8 (2026-12-25): a job whose state names no session was refused, so Dismiss and Remove All failed for it. The files are now
// kept under a synthetic owner: a fixed, recognisable session id made from the job id, the folder, and the title "job <id>".
test('keepJobScratch: a state that names no session keeps the files under a synthetic owner, and restore puts them back', async () => {
  for (const state of [null, { sessionId: 'not-an-id' }]) {
    const g = jobWith({ 'a.txt': 'a' }, { state });
    const kept = await trash.keepJobScratch({ configDir: g.cfg, jobId: JOB, cwd: CWD, now: NOW });
    assert.match(kept.manifest.sessionId, /^00000000-0000-4000-8000-[0-9a-f]{12}$/);
    assert.equal(kept.manifest.sessionId, (await trash.keepJobScratch({ configDir: jobWith({ 'b.txt': 'b' }, { state }).cfg, jobId: JOB, cwd: CWD, now: NOW })).manifest.sessionId, 'the same id for the same job');
    assert.equal(kept.manifest.cwd, CWD);
    assert.match(kept.manifest.title, /^job ab12cd34 \(scratch files of job ab12cd34\)$/);
    assert.ok(!fs.existsSync(g.tmp), 'moved');
    await eraser(g.jobDir)(); // what claude rm does next
    const [entry] = await trash.listTrash({ configDir: g.cfg });
    await trash.restore(entry, { configDir: g.cfg });
    assert.equal(fs.readFileSync(path.join(g.tmp, 'a.txt'), 'utf8'), 'a');
  }
  const resumed = jobWith({ 'a.txt': 'a' }, { state: { resumeSessionId: SID } });
  const kept = await trash.keepJobScratch({ configDir: resumed.cfg, jobId: JOB, cwd: CWD, now: NOW });
  assert.equal(kept.manifest.sessionId, SID, 'resumeSessionId stands in for a missing sessionId');
  assert.equal(kept.manifest.cwd, CWD, 'the caller folder stands in for a missing one');
  assert.equal(kept.manifest.title, `job ${JOB} (scratch files of job ${JOB})`);
});

test('symlinks: a tmp link moves as the link and its target is never touched; a link inside tmp stays a link', async (t) => {
  if (process.platform === 'win32') t.skip('directory links need junctions; the move of links is covered in trash.test.js');
  const outside = h.tempDir();
  fs.writeFileSync(path.join(outside, 'precious.txt'), 'keep me');
  const linked = jobWith();
  fs.symlinkSync(outside, linked.tmp, 'junction');
  const kept = await trash.keepJobScratch({ configDir: linked.cfg, jobId: JOB, now: NOW });
  const moved = path.join(kept.trashDir, 'jobs', JOB, 'tmp');
  assert.ok(fs.lstatSync(moved).isSymbolicLink(), 'the link itself moved');
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'keep me', 'the target is untouched');
  const inner = jobWith({ 'a.txt': 'a' });
  fs.symlinkSync(outside, path.join(inner.tmp, 'out'), 'junction');
  const kept2 = await trash.keepJobScratch({ configDir: inner.cfg, jobId: JOB, now: NOW });
  assert.ok(fs.lstatSync(path.join(kept2.trashDir, 'jobs', JOB, 'tmp', 'out')).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(outside), ['precious.txt']);
});

test('symlinks: a job folder that is a link is not looked into, and a jobs folder leading outside the config folder is refused', async (t) => {
  if (process.platform === 'win32') t.skip('directory links need junctions');
  const outside = h.tempDir();
  fs.mkdirSync(path.join(outside, 'tmp'));
  fs.writeFileSync(path.join(outside, 'tmp', 'x'), 'x');
  const cfg = h.tempDir();
  fs.mkdirSync(path.join(cfg, 'jobs'));
  fs.symlinkSync(outside, path.join(cfg, 'jobs', JOB), 'junction');
  assert.equal(await trash.keepJobScratch({ configDir: cfg, jobId: JOB, now: NOW }), undefined);
  assert.ok(fs.existsSync(path.join(outside, 'tmp', 'x')));
  const realJobs = h.tempDir();
  fs.mkdirSync(path.join(realJobs, JOB, 'tmp'), { recursive: true });
  fs.writeFileSync(path.join(realJobs, JOB, 'state.json'), JSON.stringify({ sessionId: SID }));
  fs.writeFileSync(path.join(realJobs, JOB, 'tmp', 'x'), 'x');
  const cfg2 = h.tempDir();
  fs.symlinkSync(realJobs, path.join(cfg2, 'jobs'), 'junction');
  await assert.rejects(trash.keepJobScratch({ configDir: cfg2, jobId: JOB, now: NOW }), (e) => e.code === 'EOUTSIDE');
  assert.ok(fs.existsSync(path.join(realJobs, JOB, 'tmp', 'x')), 'nothing moved');
});

test('removeJobKeepingScratch: files go to the trash first, then rm runs and erases the folder; Restore brings the files back', async () => {
  const g = jobWith({ 'report.md': '# done' });
  const calls = [];
  const out = await trash.removeJobKeepingScratch({ configDir: g.cfg, jobId: JOB, remove: eraser(g.jobDir, calls), now: NOW });
  assert.equal(out, `removed ${JOB}\n`, 'resolves what rm printed');
  assert.deepEqual(calls, ['rm']);
  assert.equal(fs.existsSync(g.jobDir), false);
  const [entry] = await trash.listTrash({ configDir: g.cfg });
  await trash.restore(entry, { configDir: g.cfg });
  assert.equal(fs.readFileSync(path.join(g.tmp, 'report.md'), 'utf8'), '# done');
});

test('removeJobKeepingScratch: with nothing to keep it only runs rm', async () => {
  const g = jobWith();
  const calls = [];
  await trash.removeJobKeepingScratch({ configDir: g.cfg, jobId: JOB, remove: eraser(g.jobDir, calls), now: NOW });
  assert.deepEqual(calls, ['rm']);
  assert.deepEqual(trashNames(g.cfg), []);
});

test('removeJobKeepingScratch: a job whose session is unknown is removed, its files kept under the synthetic owner (F8)', async () => {
  const g = jobWith({ 'a.txt': 'a' }, { state: { state: 'done' } });
  const calls = [];
  await trash.removeJobKeepingScratch({ configDir: g.cfg, jobId: JOB, remove: eraser(g.jobDir, calls), now: NOW });
  assert.deepEqual(calls, ['rm']);
  assert.equal(trashNames(g.cfg).length, 1);
});

test('removeJobKeepingScratch: when the files cannot be kept, rm never runs and the job stays whole', async () => {
  const g = jobWith({ 'a.txt': 'a' });
  const calls = [];
  const fsp = { ...fs.promises, rename: async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }, cp: async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } };
  await assert.rejects(
    trash.removeJobKeepingScratch({ configDir: g.cfg, jobId: JOB, remove: eraser(g.jobDir, calls), now: NOW, fsp }),
    /Job ab12cd34 was not removed: its scratch files \(tmp\) could not be moved to Familiar's trash/,
  );
  assert.deepEqual(calls, [], 'no rm');
  assert.equal(fs.readFileSync(path.join(g.tmp, 'a.txt'), 'utf8'), 'a');
});

test('removeJobKeepingScratch: a failed rm, or one that keeps the job, puts the files back and leaves no trash entry', async () => {
  const failed = jobWith({ 'a.txt': 'a' });
  const refusal = Object.assign(new Error('No session matching ab12cd34'), { code: 1 });
  await assert.rejects(trash.removeJobKeepingScratch({ configDir: failed.cfg, jobId: JOB, remove: async () => { throw refusal; }, now: NOW }), (e) => e === refusal);
  assert.equal(fs.readFileSync(path.join(failed.tmp, 'a.txt'), 'utf8'), 'a', 'back in place');
  assert.deepEqual(trashNames(failed.cfg), [], 'the entry is gone, trash folder name included');
  const keptByCli = jobWith({ 'b.txt': 'b' });
  const out = await trash.removeJobKeepingScratch({ configDir: keptByCli.cfg, jobId: JOB, remove: async () => 'not removed: the worktree has changes', now: NOW });
  assert.equal(out, 'not removed: the worktree has changes');
  assert.equal(fs.readFileSync(path.join(keptByCli.tmp, 'b.txt'), 'utf8'), 'b');
  assert.deepEqual(await trash.listTrash({ configDir: keptByCli.cfg }), []);
});

test('removeJobKeepingScratch: when the files cannot go back (a new tmp appeared), the entry stays restorable', async () => {
  const g = jobWith({ 'a.txt': 'old' });
  const remove = async () => {
    fs.mkdirSync(g.tmp);
    fs.writeFileSync(path.join(g.tmp, 'new.txt'), 'new');
    throw new Error('rm failed');
  };
  await assert.rejects(trash.removeJobKeepingScratch({ configDir: g.cfg, jobId: JOB, remove, now: NOW }), (e) => {
    assert.match(e.message, /^rm failed\. Its scratch files \(tmp\) stay in Familiar's trash: Restore Deleted Session… brings them back$/, 'the user is told (N2)');
    assert.equal(e.cause.message, 'rm failed');
    return true;
  });
  assert.deepEqual(fs.readdirSync(g.tmp), ['new.txt'], 'the new tmp is not replaced');
  const [entry] = await trash.listTrash({ configDir: g.cfg });
  assert.equal(fs.readFileSync(path.join(entry.dir, 'jobs', JOB, 'tmp', 'a.txt'), 'utf8'), 'old');
});

test('removeJobKeepingScratch: two removals of one job in one second get two entries', async () => {
  const a = jobWith({ 'a.txt': 'a' });
  await trash.removeJobKeepingScratch({ configDir: a.cfg, jobId: JOB, remove: eraser(a.jobDir), now: NOW });
  fs.mkdirSync(path.join(a.tmp), { recursive: true });
  fs.writeFileSync(path.join(a.jobDir, 'state.json'), JSON.stringify({ sessionId: SID }));
  fs.writeFileSync(path.join(a.tmp, 'b.txt'), 'b');
  await trash.removeJobKeepingScratch({ configDir: a.cfg, jobId: JOB, remove: eraser(a.jobDir), now: NOW });
  assert.equal((await trash.listTrash({ configDir: a.cfg })).length, 2);
  assert.deepEqual(trashNames(a.cfg).sort(), ['familiar-20261225T063000Z', 'familiar-20261225T063000Z-1']);
});

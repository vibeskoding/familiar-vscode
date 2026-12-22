'use strict';
// Following a session: `/clear` gives the job a new session id, `/cd` moves the transcript to another project folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const model = require('../../src/core/model');
const { jobIdOf, changeOf, locateTranscript } = require('../../src/core/panel-follow');
const h = require('./helpers');

test.after(h.cleanup);

const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DOCS = path.resolve('/work/docs');
const API = path.resolve('/work/api');
const job = (extra = {}) => ({ id: 'aa000001', kind: 'background', sessionId: sid(1), cwd: DOCS, ...extra });

test('jobIdOf: the job id of the first background row; none for rows of saved conversations or for an interactive session', () => {
  assert.equal(jobIdOf([{ sessionId: sid(1), cwd: DOCS }, job()]), 'aa000001');
  assert.equal(jobIdOf([{ sessionId: sid(1) }]), undefined);
  assert.equal(jobIdOf([job({ kind: 'interactive' })]), undefined);
  assert.equal(jobIdOf([]), undefined);
});

const tab = (extra = {}) => ({ jobId: 'aa000001', sessionId: sid(1), cwd: DOCS, ...extra });

test('changeOf: a new session id of the job is a follow (a /clear); the job and folder ride along; the same id and folder is no change', () => {
  assert.equal(changeOf(tab(), [job()]), undefined);
  assert.deepEqual(changeOf(tab(), [job({ sessionId: sid(2) })]), { sessionId: sid(2), jobId: 'aa000001', cwd: DOCS });
  assert.deepEqual(changeOf(tab({ jobId: 'AA000001' }), [job({ sessionId: sid(2) })]), { sessionId: sid(2), jobId: 'aa000001', cwd: DOCS }, 'job ids compare without case');
  assert.deepEqual(changeOf(tab(), [job({ sessionId: sid(2), cwd: 'relative' })]), { sessionId: sid(2), jobId: 'aa000001' }, 'a relative folder is not taken');
});

test('changeOf: the session listed in another folder or under another job (a /cd) changes the tab\'s folder and job, not its session', () => {
  assert.deepEqual(changeOf(tab(), [job({ cwd: API })]), { cwd: API });
  assert.deepEqual(changeOf(tab(), [job({ id: 'bb000002', cwd: API })]), { jobId: 'bb000002', cwd: API }, 'Claude Code lists a new job of the session in the new folder');
  assert.deepEqual(changeOf(tab(), [job({ id: 'bb000002' })]), { jobId: 'bb000002' });
  assert.equal(changeOf(tab(), [job({ cwd: undefined })]), undefined);
  assert.equal(changeOf(tab(), [job({ sessionId: sid(1).toUpperCase() })]), undefined, 'a session id that differs only in case is the same session');
});

test('changeOf: a row that is not of the agent view never counts (a saved conversation, an interactive session, a bad id), nor does an unknown job', () => {
  assert.equal(changeOf(tab(), [{ sessionId: sid(1), cwd: API }]), undefined);
  assert.equal(changeOf(tab(), [job({ kind: 'interactive', sessionId: sid(2) })]), undefined);
  assert.equal(changeOf(tab(), [job({ sessionId: 'nope' })]), undefined);
  assert.equal(changeOf(tab(), [job({ id: 'bb000002', sessionId: sid(2) })]), undefined, 'another job of another session');
  assert.equal(changeOf(tab(), []), undefined);
});

/** A fake config folder with a transcript of session `n` under the project folder of `cwd`. */
function transcript(cfg, cwd, n) {
  const file = path.join(cfg, 'projects', model.encodeProjectDir(cwd), `${sid(n)}.jsonl`);
  h.writeJsonl(file, [h.user('hello', { cwd })]);
  return file;
}

test('locateTranscript: the file under the hinted folder when it is there, else the project folder that holds it (after a /cd)', async () => {
  const cfg = h.tempDir();
  const inDocs = transcript(cfg, DOCS, 1);
  assert.equal(await locateTranscript(sid(1), { configDir: cfg, hint: DOCS }), inDocs);
  const moved = transcript(cfg, API, 2);
  assert.equal(await locateTranscript(sid(2), { configDir: cfg, hint: DOCS }), moved, 'found by session id in another project folder');
  assert.equal(await locateTranscript(sid(2), { configDir: cfg }), moved, 'no hint');
});

test('locateTranscript: nothing for an unknown session, a bad id, a missing projects folder, or a name that is not a plain file', async () => {
  const cfg = h.tempDir();
  transcript(cfg, DOCS, 1);
  assert.equal(await locateTranscript(sid(9), { configDir: cfg, hint: DOCS }), undefined);
  for (const bad of ['', 'x', '../etc/passwd', undefined, null, `${sid(1)}/../x`]) assert.equal(await locateTranscript(bad, { configDir: cfg }), undefined, String(bad));
  assert.equal(await locateTranscript(sid(1), { configDir: path.join(cfg, 'nope') }), undefined);
  const dir = path.join(cfg, 'projects', 'dirs', `${sid(5)}.jsonl`);
  fs.mkdirSync(dir, { recursive: true });
  assert.equal(await locateTranscript(sid(5), { configDir: cfg }), undefined, 'a folder named like a transcript');
});

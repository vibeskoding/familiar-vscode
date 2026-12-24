'use strict';
// Forks without a `forkedFrom` mark (src/core/forks.js): a copy of a conversation under a new session id, found by the first
// message it shares with the transcript created before it. The shape is the one seen on real transcripts (2026-12-22).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { firstMessageOf, markCopies, CopyFinder } = require('../../src/core/forks');
const projects = require('../../src/core/projects');
const sources = require('../../src/core/sources');
const model = require('../../src/core/model');
const h = require('./helpers');

test.after(h.cleanup);

const sid = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const MESSAGE = 'aaaaaaaa-0000-4000-8000-000000000001';
const OTHER = 'aaaaaaaa-0000-4000-8000-000000000002';

test('markCopies: the newer of two rows with one first message is the copy; a tie, no creation time, no message and a compaction are not', () => {
  const row = (n, bornAt, firstMessage = MESSAGE, extra = {}) => ({ sessionId: sid(n), bornAt, firstMessage, ...extra });
  const sourcesOf = (rows) => markCopies(rows).map((r) => r.copiedFrom);
  assert.deepEqual(sourcesOf([row(2, 20), row(1, 10), row(3, 30)]), [sid(1), undefined, sid(1)]);
  assert.deepEqual(sourcesOf([row(1, 10), row(2, 10)]), [undefined, undefined]);
  assert.deepEqual(sourcesOf([row(1, 0), row(2, 20)]), [undefined, undefined]);
  assert.deepEqual(sourcesOf([row(1, 10, ''), row(2, 20, '')]), [undefined, undefined]);
  assert.deepEqual(sourcesOf([row(1, 10), row(2, 20, OTHER)]), [undefined, undefined]);
  assert.deepEqual(sourcesOf([row(1, 10), row(2, 20, MESSAGE, { compactHead: OTHER })]), [undefined, undefined]);
  assert.deepEqual(markCopies([]), []);
});

test('firstMessageOf: the first user or assistant record, not another record, a cut line or a value that is no uuid', () => {
  const lines = ['{"type":"attachment","uuid":"' + OTHER + '"}', '{"type":"user","uuid":"x"}', '{"type":"user","uuid":"', `{"type":"assistant","uuid":"${MESSAGE}"}`];
  assert.equal(firstMessageOf(lines.join('\n')), MESSAGE);
  assert.equal(firstMessageOf(lines.slice(0, 3).join('\n')), undefined);
  assert.equal(firstMessageOf(undefined), undefined);
});

/** A project folder with a source conversation, then a copy of it and an unrelated one, created in that order. */
async function world() {
  const configDir = h.tempDir('copies-');
  const cwd = path.join(configDir, 'work');
  const dir = path.join(configDir, 'projects', model.encodeProjectDir(cwd));
  const write = async (n, uuid) => {
    h.writeJsonl(path.join(dir, `${sid(n)}.jsonl`), [{ type: 'user', uuid, sessionId: sid(n), cwd, message: { role: 'user', content: `prompt ${n}` } }]);
    await new Promise((resolve) => setTimeout(resolve, 30));
  };
  await write(1, MESSAGE);
  await write(2, MESSAGE);
  await write(3, OTHER);
  return { configDir, cwd, file: (n) => path.join(dir, `${sid(n)}.jsonl`) };
}

const BIRTH = fs.statSync(__filename).birthtimeMs > 0 ? false : 'this file system keeps no creation time';

test('the listing of saved conversations and the rows of the agent view both mark the copy, and only it', { skip: BIRTH }, async () => {
  const w = await world();
  const rows = await new projects.ProjectsSource({ configDir: w.configDir }).list([w.cwd]);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.sessionId, r.copiedFrom])), { [sid(1)]: undefined, [sid(2)]: sid(1), [sid(3)]: undefined });
  assert.match(model.iconNameOf(rows.find((r) => r.sessionId === sid(2)), { folders: [w.cwd] }), /^root-fork-/);
  const agents = new sources.AgentsSource(() => 'claude', { configDir: w.configDir });
  assert.equal((await agents.withForks({ sessionId: sid(2), cwd: w.cwd })).copiedFrom, sid(1));
  assert.equal('copiedFrom' in (await agents.withForks({ sessionId: sid(1), cwd: w.cwd })), false);
  assert.equal('copiedFrom' in (await agents.withForks({ sessionId: sid(3), cwd: w.cwd })), false);
  assert.equal(await new CopyFinder().sourceOf(w.file(9)), undefined, 'no such transcript');
});

'use strict';
// Forks without a `forkedFrom` mark (src/core/forks.js): a copy of a conversation under a new session id, found by the first
// message it shares with the transcript created before it. The shape is the one seen on real transcripts (2026-12-22).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { firstMessageOf, isSavedFork, markCopies, CopyFinder } = require('../../src/core/forks');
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

// The records as CLI 2.1.357 wrote them (2026-12-30): `claude -p --resume --fork-session "/rename ..."` queues its command before the copied records.
const RENAMED = { type: 'queue-operation', operation: 'enqueue', content: '/rename Fork of T' };

test('isSavedFork: a /rename queued before any message; not another prompt, not a rename later on, not a cut or empty head', () => {
  const lines = (...records) => records.map((r) => JSON.stringify(r)).join('\n');
  const message = h.user('hello', { uuid: MESSAGE });
  assert.equal(isSavedFork(lines({ type: 'custom-title' }, RENAMED, { type: 'queue-operation', operation: 'dequeue' }, message)), true);
  assert.equal(isSavedFork(lines(RENAMED)), true, 'the messages are not written yet');
  assert.equal(isSavedFork(lines({ ...RENAMED, content: 'Fix it' }, message)), false);
  assert.equal(isSavedFork(lines({ ...RENAMED, content: undefined }, message)), false);
  assert.equal(isSavedFork(lines(message, RENAMED)), false, 'renamed in a chat of its own');
  assert.equal(isSavedFork(lines(h.user('{"type":"queue-operation","content":"/rename x"}', { uuid: MESSAGE }))), false, 'quoted in a prompt');
  for (const head of ['', undefined, '{"type":"queue-operation","operation":"enq']) assert.equal(isSavedFork(head), false, String(head));
});

/** The session a row says it was forked from (the rule of the tooltip, model.js `forkSourceOf`). */
const sourceOfRow = (r) => (r.forkedFrom || []).at(-1) || r.copiedFrom;

/** P, its /branch copy S (marked with P), P used again, then F, a print-mode fork of S that took over the marks. `without` leaves some out. */
async function branched(without = []) {
  const configDir = h.tempDir('branched-');
  const cwd = path.join(configDir, 'work');
  const dir = path.join(configDir, 'projects', model.encodeProjectDir(cwd));
  const file = (n) => path.join(dir, `${sid(n)}.jsonl`);
  const write = async (n, title, { marks, before = [], after = [] } = {}) => {
    const mark = marks ? { forkedFrom: { sessionId: marks, messageUuid: MESSAGE } } : {};
    h.writeJsonl(file(n), [...before, h.user('one', { uuid: MESSAGE, sessionId: sid(n), cwd, ...mark }), h.assistant('done', { uuid: OTHER, sessionId: sid(n), cwd, ...mark }), ...after, { type: 'custom-title', customTitle: title }]);
    const { birthtimeMs } = fs.statSync(file(n));
    // Wait for the condition the listing needs: the next file is created later than this one. Asked of the file system itself, whose
    // clock for creation times is coarser than Date.now() (a few milliseconds on Linux).
    const probe = path.join(configDir, 'probe');
    for (;;) {
      fs.writeFileSync(probe, '');
      const born = fs.statSync(probe).birthtimeMs;
      fs.rmSync(probe);
      if (born > birthtimeMs) break;
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  await write(1, 'P');
  await write(2, 'P (Branch)', { marks: sid(1) });
  await write(3, 'Fork of P (Branch)', { marks: sid(1), before: [RENAMED] });
  const at = Date.now();
  // P was used after S, and the fork was made last. No time is before the files were made: macOS moves the time a file was made back with it.
  for (const [n, time] of [[2, at], [1, at + 1000], [3, at + 2000]]) fs.utimesSync(file(n), time / 1000, time / 1000);
  for (const n of without) fs.rmSync(file(n));
  return { configDir, cwd, file };
}

test('a fork of a /branch copy is a copy of that one: the original is not replaced by it, in the saved list and in the agent view', { skip: BIRTH }, async () => {
  const w = await branched();
  const rows = await new projects.ProjectsSource({ configDir: w.configDir }).list([w.cwd]);
  const seen = Object.fromEntries(rows.map((r) => [r.title, { source: sourceOfRow(r), rewoundTo: r.rewoundTo }]));
  assert.deepEqual(seen, { P: { source: undefined, rewoundTo: undefined }, 'P (Branch)': { source: sid(1), rewoundTo: undefined }, 'Fork of P (Branch)': { source: sid(2), rewoundTo: undefined } });
  const agents = new sources.AgentsSource(() => 'claude', { configDir: w.configDir });
  assert.equal(sourceOfRow(await agents.withForks({ sessionId: sid(3), cwd: w.cwd })), sid(2));
  assert.equal(sourceOfRow(await agents.withForks({ sessionId: sid(2), cwd: w.cwd })), sid(1));
});

test('a /branch copy still replaces an original that was not used since', async () => {
  const w = await branched([3]);
  const later = Date.now() / 1000 + 5;
  fs.utimesSync(w.file(2), later, later);
  const rows = await new projects.ProjectsSource({ configDir: w.configDir }).list([w.cwd]);
  assert.equal(rows.find((r) => r.sessionId === sid(1)).rewoundTo, sid(2));
});

test('a fork whose source is deleted is still a fork, of the session its records name', async () => {
  const w = await branched([1, 2]);
  const [row] = await new projects.ProjectsSource({ configDir: w.configDir }).list([w.cwd]);
  assert.equal(sourceOfRow(row), sid(1));
});

test('a fork listed while it is being written reads the same once it is complete', async () => {
  const w = await branched();
  const whole = fs.readFileSync(w.file(3), 'utf8');
  const source = new projects.ProjectsSource({ configDir: w.configDir });
  const forkRow = async () => (await source.list([w.cwd])).find((r) => r.sessionId === sid(3));
  for (const cut of [whole.indexOf('"content":"/rename'), whole.indexOf('\n') + 1]) {
    fs.writeFileSync(w.file(3), whole.slice(0, cut));
    await forkRow();
    fs.writeFileSync(w.file(3), whole);
    const row = await forkRow();
    assert.deepEqual([row.forkedFrom, row.inherited], [[], [sid(1)]], `cut at ${cut}`);
  }
});

test('a fork of a compacted chat listed before its boundary is written is still taken for a chat that opens compacted', async () => {
  const configDir = h.tempDir('early-');
  const cwd = path.join(configDir, 'work');
  const file = path.join(configDir, 'projects', model.encodeProjectDir(cwd), `${sid(1)}.jsonl`);
  const records = [RENAMED, { type: 'system', subtype: 'compact_boundary', uuid: MESSAGE, parentUuid: null, cwd }, h.user('summary', { uuid: OTHER, sessionId: sid(1), cwd })];
  h.writeJsonl(file, records.slice(0, 1));
  const src = new projects.ProjectsSource({ configDir });
  await src.list([cwd]);
  h.writeJsonl(file, records);
  await src.list([cwd]);
  const { compactHead, opensCompacted } = src.files.get(file);
  assert.deepEqual({ compactHead, opensCompacted }, { compactHead: MESSAGE, opensCompacted: true });
});

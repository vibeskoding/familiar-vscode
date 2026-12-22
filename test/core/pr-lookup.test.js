'use strict';
// The pull request of a branch from `gh`: the parser, the cache, and the failures that must read as "none": a missing `gh`, a failing one,
// one that hangs (the real host.run with a fake script and a short timeout), bad output.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const host = require('../../src/core/host');
const { PrLookup, statusOf, parsePr, TTL_MS, TIMEOUT_MS } = require('../../src/core/pr-lookup');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const GOOD = JSON.stringify({ number: 15, url: 'https://github.com/vibeskoding/familiar-vscode/pull/15', state: 'OPEN', isDraft: false });

test('parsePr: the three states and the shape checks', () => {
  assert.deepEqual(parsePr(GOOD), { number: 15, url: 'https://github.com/vibeskoding/familiar-vscode/pull/15', status: 'open' });
  assert.equal(parsePr(GOOD.replace('false', 'true')).status, 'draft', 'a draft');
  assert.equal(parsePr(GOOD.replace(',"isDraft":false', '')).status, 'open', 'no isDraft field: not a draft');
  assert.equal(parsePr(GOOD.replace('OPEN', 'MERGED')).status, 'merged');
  assert.equal(parsePr(GOOD.replace('OPEN', 'CLOSED')).status, 'closed');
  const bad = ['', 'not json', 'null', '[]', '{}', GOOD.replace('OPEN', 'DRAFT'), GOOD.replace('15', '0'), GOOD.replace('15', '1.5'), GOOD.replace('"number":15', '"number":"15"'),
    GOOD.replace('https:', 'http:'), GOOD.replace('https://github.com/vibeskoding/familiar-vscode/pull/15', 'javascript:alert(1)'), GOOD.replace('https://github.com/vibeskoding/familiar-vscode/pull/15', 'nourl')];
  for (const text of bad) assert.equal(parsePr(text), undefined, text);
});

function clocked(run, options = {}) {
  const clock = { now: 1000 };
  const lookup = new PrLookup({ run, clock: () => clock.now, ...options });
  return { lookup, clock };
}

test('lookup: asks `gh pr view --json number,url,state,isDraft,reviewDecision` in the folder and keeps the answer for the time to live', async () => {
  const calls = [];
  const { lookup, clock } = clocked(async (file, args, options) => { calls.push([file, args, options.cwd]); return GOOD; }, { ttlMs: 1000 });
  assert.equal(lookup.cached('/w', 'main'), undefined);
  assert.equal((await lookup.lookup('/w', 'main')).number, 15);
  assert.deepEqual(calls[0].slice(0, 3), ['gh', ['pr', 'view', '--json', 'number,url,state,isDraft,reviewDecision'], '/w']);
  await lookup.lookup('/w', 'main');
  assert.equal(calls.length, 1, 'kept');
  assert.equal(lookup.cached('/w', 'main').number, 15);
  clock.now += 999;
  await lookup.lookup('/w', 'main');
  assert.equal(calls.length, 1, 'limit - 1');
  clock.now += 1;
  await lookup.lookup('/w', 'main');
  assert.equal(calls.length, 2, 'limit: asked again');
  await lookup.lookup('/w', 'other');
  assert.equal(calls.length, 3, 'another branch is another key');
});

test('lookup: a failure, bad output and no pull request are all "none", kept like an answer, and never throw', async () => {
  for (const run of [async () => { throw Object.assign(new Error('no pull requests found'), { code: 1 }); }, async () => 'garbage', async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); }]) {
    let n = 0;
    const { lookup } = clocked(async (...a) => { n += 1; return run(...a); });
    assert.equal(await lookup.lookup('/w', 'main'), null);
    assert.equal(lookup.cached('/w', 'main'), null);
    await lookup.lookup('/w', 'main');
    assert.equal(n, 1, 'the failure is not retried at once');
  }
});

test('lookup: concurrent callers share one call; the cache is bounded', async () => {
  let n = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const { lookup } = clocked(async () => { n += 1; await gate; return GOOD; }, { maxEntries: 2 });
  const both = Promise.all([lookup.lookup('/w', 'a'), lookup.lookup('/w', 'a')]);
  release();
  await both;
  assert.equal(n, 1);
  await lookup.lookup('/w', 'b');
  await lookup.lookup('/w', 'c');
  assert.equal(lookup.cache.size, 2);
  assert.equal(lookup.cached('/w', 'a'), undefined, 'the oldest was dropped');
});

function fakeGh(body) {
  const dir = tempDir('test-gh-');
  const file = path.join(dir, 'gh');
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return { dir, file };
}

test('real host.run: a fake gh that answers, one that fails, one that hangs (killed at the timeout) and a missing one', { skip: process.platform === 'win32' }, async () => {
  const cwd = tempDir('test-gh-cwd-');
  const ok = fakeGh(`echo '${GOOD}'`);
  assert.equal((await new PrLookup({ run: host.run, program: () => ok.file }).lookup(cwd, 'main')).number, 15);
  const fail = fakeGh('echo boom >&2; exit 1');
  assert.equal(await new PrLookup({ run: host.run, program: () => fail.file }).lookup(cwd, 'main'), null);
  const hang = fakeGh('sleep 30');
  const started = Date.now();
  assert.equal(await new PrLookup({ run: host.run, program: () => hang.file, timeoutMs: 300 }).lookup(cwd, 'main'), null);
  assert.ok(Date.now() - started < 5000, 'a hanging gh does not hold the lookup');
  assert.equal(await new PrLookup({ run: host.run, program: () => path.join(cwd, 'no-such-gh') }).lookup(cwd, 'main'), null);
  assert.equal(await new PrLookup({ run: host.run, program: () => ok.file }).lookup(path.join(cwd, 'gone'), 'main'), null, 'a folder that is gone');
});

test('the owner\'s limits: an answer is kept 60 s, a call is cut at 5 s', () => {
  assert.equal(TTL_MS, 60 * 1000);
  assert.equal(TIMEOUT_MS, 5000);
});

test('statusOf: ended first, then draft, then the reviewers, else open; an unknown or empty decision is open', () => {
  const of = (state, isDraft, reviewDecision) => statusOf({ state, isDraft, reviewDecision });
  assert.deepEqual([of('MERGED', true, 'CHANGES_REQUESTED'), of('CLOSED', true, 'APPROVED')], ['merged', 'closed']);
  assert.equal(of('OPEN', true, 'APPROVED'), 'draft');
  assert.deepEqual([of('OPEN', false, 'CHANGES_REQUESTED'), of('OPEN', false, 'APPROVED'), of('OPEN', false, 'REVIEW_REQUIRED')], ['changes', 'approved', 'review']);
  for (const none of ['', undefined, null, 'SOMETHING_NEW', 'constructor']) assert.equal(of('OPEN', false, none), 'open', String(none));
});

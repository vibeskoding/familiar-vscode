'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { Tail } = require('../../src/core/transcript-tail');
const { Transcript, SESSION } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail('timed out');
};

/** A watcher stand-in that records open and closed watchers and lets the test fire events. */
function fakeWatch() {
  const made = [];
  const watch = (file, options, listener) => {
    const w = new EventEmitter();
    w.file = file;
    w.listener = listener;
    w.closed = false;
    w.close = () => { w.closed = true; };
    made.push(w);
    return w;
  };
  return { watch, made };
}

function setup({ resolve, watch, pollMs = 20 } = {}) {
  const dir = tempDir('transcript-');
  const file = path.join(dir, `${SESSION}.jsonl`);
  const t = new Transcript();
  t.user('one');
  fs.writeFileSync(file, t.text_());
  const session = new TranscriptSession({ file, cwd: '/w/repo' });
  const seen = [];
  const events = { missing: 0, errors: [] };
  const tail = new Tail({
    session, resolve: resolve || (async () => undefined), watch, pollMs, debounceMs: 1,
    onUpdate: (r) => seen.push(r), onMissing: () => { events.missing += 1; }, onError: (e) => events.errors.push(e),
  });
  return { tail, session, file, t, seen, events, dir };
}

test('start reads the file once, then the poll picks up appended turns without any watcher event', async () => {
  const { tail, session, file, t, seen } = setup({ watch: () => { throw new Error('no watcher here'); } });
  await tail.start();
  assert.equal(session.size, 1);
  assert.equal(seen.length, 1);
  t.lines = [];
  t.text('two');
  fs.appendFileSync(file, t.text_());
  // The index holds the new turn a moment before the update is announced.
  await until(() => seen.length === 2);
  assert.equal(session.size, 2);
  assert.equal(seen[seen.length - 1].from, 1);
  tail.dispose();
});

test('a watcher event triggers a quick refresh; pause closes the watcher and the timers, start opens them again, dispose closes for good', async () => {
  const { watch, made } = fakeWatch();
  const { tail, session, file, t } = setup({ watch, pollMs: 100000 });
  await tail.start();
  assert.equal(made.length, 1);
  assert.equal(made[0].closed, false);
  t.lines = [];
  t.text('two');
  fs.appendFileSync(file, t.text_());
  made[0].listener('change');
  await until(() => session.size === 2);
  tail.pause();
  assert.equal(made[0].closed, true);
  assert.equal(tail.timer, undefined);
  await tail.start();
  assert.equal(made.length, 2, 'a new watcher after resume');
  tail.dispose();
  assert.equal(made[1].closed, true);
  assert.equal(tail.timer, undefined);
  assert.equal(tail.debounce, undefined);
});

test('a watcher error leaves the poll running', async () => {
  const { watch, made } = fakeWatch();
  const { tail, session, file, t } = setup({ watch });
  await tail.start();
  made[0].emit('error', new Error('boom'));
  t.lines = [];
  t.text('two');
  fs.appendFileSync(file, t.text_());
  await until(() => session.size === 2);
  tail.dispose();
});

test('when the file moves, the lookup by session id finds it and the list restarts on the new file (the epoch rises)', async () => {
  const dir = tempDir('transcript-');
  const moved = path.join(dir, 'new', `${SESSION}.jsonl`);
  const { watch, made } = fakeWatch();
  const { tail, session, file, seen } = setup({ watch, resolve: async () => (fs.existsSync(moved) ? moved : undefined) });
  await tail.start();
  const epoch = session.epoch;
  fs.mkdirSync(path.dirname(moved));
  fs.renameSync(file, moved);
  await until(() => session.file === moved && session.size === 1);
  assert.equal(session.epoch, epoch + 1);
  await until(() => seen.length >= 2);
  assert.ok(seen.length >= 2, 'the new file was read after the move');
  assert.equal(made[0].closed, true, 'the watcher of the old place is closed');
  assert.equal(made[made.length - 1].file, moved);
  tail.dispose();
  assert.ok(made.every((w) => w.closed), 'every watcher is closed after dispose');
});

test('retarget (/clear): the old file is dropped at once, the folder is watched until the new file is created, then it is read and every watcher closes on dispose', async () => {
  const { watch, made } = fakeWatch();
  let next;
  const { tail, session, file, dir, seen } = setup({ watch, resolve: async () => (next && fs.existsSync(next) ? next : undefined) });
  await tail.start();
  assert.equal(session.size, 1);
  await tail.retarget();
  assert.equal(session.file, undefined, 'nothing of the old file stays');
  assert.equal(session.size, 0);
  assert.equal(made.filter((w) => !w.closed).length, 1, 'only the folder watcher is open');
  assert.equal(made[made.length - 1].file, dir);
  next = path.join(dir, '99999999-9999-4999-8999-999999999999.jsonl');
  const fresh = new Transcript();
  fresh.user('after the clear');
  fs.writeFileSync(next, fresh.text_());
  made[made.length - 1].listener();
  // The index holds the new file a moment before the update is announced: wait for the announcement, the last thing that happens.
  await until(() => session.file === next && session.size === 1 && seen.length >= 2);
  assert.equal(made.filter((w) => !w.closed).length, 1, 'the folder watcher closed, the file watcher is open');
  assert.notEqual(file, next);
  tail.dispose();
  assert.ok(made.every((w) => w.closed));
});

test('a file that is gone and cannot be found is reported once and the poll slows down', async () => {
  const { tail, file, events } = setup({});
  await tail.start();
  fs.rmSync(file);
  await until(() => events.missing === 1);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(events.missing, 1);
  assert.equal(tail.missing, true);
  tail.dispose();
});

test('a failing read other than a missing file goes to onError and the tail keeps running', async () => {
  const { tail, session, events } = setup({});
  session.refresh = async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); };
  await tail.start();
  assert.equal(events.errors.length >= 1, true);
  assert.equal(events.errors[0].code, 'EACCES');
  tail.dispose();
});

test('a trigger during a refresh asks for one more refresh, never two at once', async () => {
  const { tail, session } = setup({});
  let running = 0;
  let peak = 0;
  let calls = 0;
  session.refresh = async () => {
    running += 1;
    peak = Math.max(peak, running);
    calls += 1;
    await new Promise((r) => setTimeout(r, 15));
    running -= 1;
    return { changed: false, reset: false, from: 0 };
  };
  tail.active = true;
  await Promise.all([tail.run(), tail.run(), tail.run()]);
  assert.equal(peak, 1);
  assert.equal(calls, 2, 'the first run plus one follow-up');
  tail.dispose();
});

test('dispose stops every timer: nothing runs after it', async () => {
  const { tail, session } = setup({});
  await tail.start();
  let calls = 0;
  session.refresh = async () => { calls += 1; return { changed: false, reset: false, from: 0 }; };
  tail.dispose();
  tail.poke();
  await tail.start();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(calls, 0);
});

test('a watcher that never fires is found out: after two polls that find growth alone the tail polls fast, and one event brings it back', async () => {
  const { watch, made } = fakeWatch();
  const { tail, session, file, t, seen } = setup({ watch, pollMs: 15 });
  await tail.start();
  assert.equal(tail.blind, false, 'a watcher is open and nothing is missed yet');
  // The index holds a new turn before the tail has counted the read: wait for the update it announces after counting.
  const read = (size) => until(() => session.size === size && seen.length === size);
  const grow = async (text, size) => {
    t.lines = [];
    t.text(text);
    fs.appendFileSync(file, t.text_());
    await read(size);
  };
  await grow('two', 2);
  assert.equal(tail.blind, false, 'one poll-only growth is not enough');
  await grow('three', 3);
  assert.equal(tail.blind, true, 'two in a row: the watcher is blind');
  t.lines = [];
  t.text('four');
  fs.appendFileSync(file, t.text_());
  made[0].listener('change');
  await read(4);
  assert.equal(tail.blind, false, 'an event that announced growth ends it');
  tail.dispose();
});

test('with no watcher at all (it failed to open) the tail is blind from the start and reads growth by the poll', async () => {
  const { tail, session, file, t } = setup({ watch: () => { throw new Error('EMFILE'); }, pollMs: 15 });
  await tail.start();
  assert.equal(tail.blind, true);
  t.lines = [];
  t.text('two');
  fs.appendFileSync(file, t.text_());
  await until(() => session.size === 2);
  tail.dispose();
});

test('a blind tail polls every BLIND_POLL_MS, which is shorter than the normal poll', async () => {
  const { BLIND_POLL_MS, POLL_MS } = require('../../src/core/transcript-tail');
  assert.ok(BLIND_POLL_MS < POLL_MS);
  const { tail } = setup({ watch: () => { throw new Error('no'); }, pollMs: POLL_MS });
  await tail.start();
  tail.timer && clearTimeout(tail.timer);
  tail.timer = undefined;
  let delay;
  const real = global.setTimeout;
  global.setTimeout = (fn, ms) => { delay = ms; return real(() => undefined, 0); };
  try {
    tail.schedule();
  } finally {
    global.setTimeout = real;
  }
  assert.equal(delay, BLIND_POLL_MS);
  tail.dispose();
});

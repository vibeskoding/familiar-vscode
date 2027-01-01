'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { Terminal } = require('@xterm/headless');
const { AttachScreen, MAX_PENDING_BYTES } = require('../../src/core/attach-screen');
const f = require('./screen-fixture');

function fake() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.written = [];
  child.stdin = Object.assign(new EventEmitter(), { write: (data) => child.written.push(data), end: () => { child.closed = true; } });
  return child;
}

const launch = { file: '/bin/sh', args: [], env: {}, cols: 60, rows: 30 };
const bytes = (lines) => Buffer.from(`\x1b[?1049h\x1b[H\x1b[2J${lines.join('\r\n')}`);
const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
/** How long a loaded machine may take to parse the chunks before the first render; a bound, not an expectation. */
const FIRST_RENDER_BOUND_MS = 5000;
/** Waits until `done()` holds, polling every few ms, for at most FIRST_RENDER_BOUND_MS. */
async function until(done) {
  for (const end = Date.now() + FIRST_RENDER_BOUND_MS; !done() && Date.now() < end;) await wait(5);
}

function reader(options = {}) {
  const child = fake();
  const replies = [];
  const ended = [];
  let spawned;
  const screen = new AttachScreen({ launch, Terminal, renderMs: 5, onReply: (text) => replies.push(text), onEnd: () => ended.push(true), spawn: (...args) => { spawned = args; return child; }, ...options });
  screen.start();
  return { screen, child, replies, ended, spawned: () => spawned };
}

test('it reports the reply on the screen, once per render interval however many chunks arrive', async () => {
  const r = reader();
  for (const chunk of [bytes(f.screen([f.said('One')])), bytes(f.screen([f.said('One two')]))]) r.child.stdout.emit('data', chunk);
  // The terminal parses the chunks before the render timer starts: on a loaded machine that can take longer than a fixed wait.
  await until(() => r.replies.length > 0);
  await wait();
  assert.deepEqual(r.replies, ['One two']);
  r.screen.stop();
});

test('nothing is ever written to the process, not even the answers to terminal queries', async () => {
  const r = reader();
  r.child.stdout.emit('data', Buffer.from('\x1b[6n\x1b[c\x1b[>c'));
  await wait();
  r.screen.stop();
  assert.deepEqual(r.child.written, []);
  assert.equal(r.child.closed, true);
  assert.equal(r.spawned()[2].detached, true);
});

test('a flood ends the reader; so does the process ending, once', async () => {
  const flood = reader();
  flood.child.stdout.emit('data', Buffer.alloc(MAX_PENDING_BYTES + 1, 'a'));
  assert.deepEqual(flood.ended, [true]);
  assert.equal(flood.child.closed, true);
  const gone = reader();
  gone.child.emit('exit', 1);
  gone.child.emit('error', new Error('late'));
  assert.deepEqual(gone.ended, [true]);
});

test('after stop nothing more is reported', async () => {
  const r = reader();
  r.child.stdout.emit('data', bytes(f.screen([f.said('Late')])));
  r.screen.stop();
  await wait();
  assert.deepEqual(r.replies, []);
  assert.deepEqual(r.ended, []);
});

test('a frame the CLI is still drawing is not looked at; one that never ends is, after a while', async () => {
  const r = reader();
  r.child.stdout.emit('data', bytes(f.screen([f.said('Whole')])));
  await until(() => r.replies.length > 0);
  r.child.stdout.emit('data', Buffer.concat([Buffer.from('\x1b[?2026h'), bytes(f.screen([f.said('Ha')]))]));
  await wait(15);
  assert.deepEqual(r.replies, ['Whole']);
  r.child.stdout.emit('data', Buffer.concat([bytes(f.screen([f.said('Half and whole')])), Buffer.from('\x1b[?2026l')]));
  await until(() => r.replies.length > 1);
  assert.deepEqual(r.replies, ['Whole', 'Half and whole']);
  r.child.stdout.emit('data', Buffer.concat([Buffer.from('\x1b[?2026h'), bytes(f.screen([f.said('Stuck')]))]));
  await until(() => r.replies.length > 2);
  assert.equal(r.replies.at(-1), 'Stuck');
  r.screen.stop();
});

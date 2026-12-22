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

'use strict';
// tools/screenshots/capture.js: when its watchdog fires, the VS Code window it started must be stopped before the process exits
// (review of WP04, W4-4). The window is stood in for by a server on a local port, which is what the DevTools port of the real one is.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { runWindowBounded, portClosed } = require('../../tools/screenshots/capture');

const WATCHDOG_MS = 60;
const PORT_WAIT_MS = 2000;
const NEVER = () => new Promise(() => undefined);

/** A server on a free port; `close()` stops it. */
async function listening() {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const sockets = new Set();
  server.on('connection', (s) => sockets.add(s));
  return { port: server.address().port, close: () => new Promise((resolve) => { for (const s of sockets) s.destroy(); server.close(resolve); }) };
}

test('portClosed: false while something listens (bounded), true once it is gone', async () => {
  const window = await listening();
  try {
    assert.equal(await portClosed(window.port, 300), false);
  } finally {
    await window.close();
  }
  assert.equal(await portClosed(window.port, PORT_WAIT_MS), true);
});

test('a run that outlasts the watchdog stops the window, once, with the reason, and the timeout still rejects', async () => {
  const window = await listening();
  const reasons = [];
  try {
    await assert.rejects(
      runWindowBounded(NEVER(), { what: 'the capture did not finish', watchdogMs: WATCHDOG_MS, stopWindow: async (why) => { reasons.push(why); await window.close(); } }),
      /timed out after 60 ms: the capture did not finish/,
    );
    assert.equal(reasons.length, 1);
    assert.match(reasons[0], /the capture did not finish/);
    assert.equal(await portClosed(window.port, PORT_WAIT_MS), true, 'the window is gone');
  } finally {
    await window.close();
  }
});

test('a run that passes or fails by itself has ended its window: nothing is stopped, and the result goes through', async () => {
  const stopWindow = async () => { throw new Error('must not be called'); };
  assert.equal(await runWindowBounded(Promise.resolve('done'), { what: 'x', watchdogMs: 1000, stopWindow }), 'done');
  await assert.rejects(runWindowBounded(Promise.reject(new Error('Test run failed with code 1')), { what: 'x', watchdogMs: 1000, stopWindow }), /Test run failed with code 1/);
});

test('a failing stopWindow does not hide the timeout', async () => {
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    await assert.rejects(
      runWindowBounded(NEVER(), { what: 'the capture did not finish', watchdogMs: WATCHDOG_MS, stopWindow: async () => { throw new Error('no devtools'); } }),
      /timed out after 60 ms/,
    );
  } finally {
    console.error = original;
  }
  assert.deepEqual(errors, ['could not stop the window: no devtools']);
});

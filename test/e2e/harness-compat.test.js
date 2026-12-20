'use strict';
// The two stand-ins that let the end-to-end suite run in the extension host of VS Code 1.94 (Node 20.16: no global WebSocket, no
// `run({ isolation: 'none' })`): test/e2e/lib/websocket.js and test/e2e/lib/node20-runner.js. These are unit tests of the harness,
// run by `npm test` on the current Node; the suite itself runs on 1.94 in the end-to-end job.
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { WebSocket, encode, decode } = require('./lib/websocket');
const { run } = require('./lib/node20-runner');

const REPO = path.resolve(__dirname, '..', '..');
const SCRATCH = fs.mkdtempSync(path.join(REPO, '.cache', 'test-e2e-compat-'));
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const WAIT_MS = 5000;
// Payload sizes at the frame length boundaries: 7-bit length (125), 16-bit length (126, 65535), 64-bit length (65536).
const SIZES = [0, 1, 125, 126, 65535, 65536];

after(() => fs.rmSync(SCRATCH, { recursive: true, force: true }));

/** A server frame (not masked) for `payload`. */
function serverFrame(opcode, payload, fin = true) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([(fin ? 0x80 : 0) | opcode, n]) : n <= 0xffff ? Buffer.from([(fin ? 0x80 : 0) | opcode, 126, n >> 8, n & 0xff]) : null;
  if (head) return Buffer.concat([head, payload]);
  const long = Buffer.alloc(10);
  long[0] = (fin ? 0x80 : 0) | opcode;
  long[1] = 127;
  long.writeBigUInt64BE(BigInt(n), 2);
  return Buffer.concat([long, payload]);
}

/** A WebSocket server on a free port: `onFrame(socket, opcode, text)` gets every client frame. Resolves `{ url, close }`. */
function listen(onFrame, { upgrade = true } = {}) {
  const server = http.createServer((req, res) => {
    res.writeHead(200);
    res.end('not a socket');
  });
  const sockets = new Set();
  server.on('upgrade', (req, socket) => {
    if (!upgrade) return socket.destroy();
    sockets.add(socket);
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      for (let frame = decodeMasked(pending); frame; frame = decodeMasked(pending)) {
        pending = pending.subarray(frame.size);
        onFrame(socket, frame.opcode, frame.text);
      }
    });
    socket.on('error', () => undefined);
    return undefined;
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `ws://127.0.0.1:${server.address().port}/devtools/page/1`,
    close: () => { for (const s of sockets) s.destroy(); server.close(); },
  })));
}

/** Decodes a masked client frame: `{ opcode, text, size }`, or null while the frame is incomplete. */
function decodeMasked(buffer) {
  if (buffer.length < 2) return null;
  assert.equal(buffer[1] & 0x80, 0x80, 'a client frame is masked');
  let length = buffer[1] & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return null;
    length = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  const size = offset + 4 + length;
  if (buffer.length < size) return null;
  const key = buffer.subarray(offset, offset + 4);
  const body = Buffer.from(buffer.subarray(offset + 4, size));
  for (let i = 0; i < length; i += 1) body[i] ^= key[i % 4];
  return { opcode: buffer[0] & 0x0f, text: body.toString('utf8'), size };
}

/** Resolves once `condition()` holds (a short poll, bounded). */
async function waitUntil(condition) {
  const deadline = Date.now() + WAIT_MS;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Resolves with the next event of `type` of `socket`. */
const next = (socket, type) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`no ${type} event`)), WAIT_MS);
  socket.addEventListener(type, (event) => { clearTimeout(timer); resolve(event); }, { once: true });
});

describe('WebSocket client (Node without a global WebSocket)', () => {
  it('encodes masked client frames and decodes server frames at every length boundary', () => {
    for (const size of SIZES) {
      const payload = Buffer.alloc(size, 'a');
      const framed = encode(1, payload);
      const parsed = decodeMasked(framed);
      assert.equal(parsed.opcode, 1);
      assert.equal(parsed.text.length, size, `masked frame of ${size} bytes`);
      const back = decode(serverFrame(1, payload));
      assert.equal(back.payload.length, size);
      assert.equal(back.fin, true);
    }
  });

  it('waits for the rest of a frame that arrived in pieces', () => {
    const frame = serverFrame(1, Buffer.from('hello'));
    for (let cut = 0; cut < frame.length; cut += 1) assert.equal(decode(frame.subarray(0, cut)), null, `cut at ${cut}`);
    assert.equal(decode(frame).payload.toString(), 'hello');
  });

  it('opens, sends text both ways at the boundary sizes, and keeps Unicode intact', async () => {
    const server = await listen((socket, opcode, text) => socket.write(serverFrame(1, Buffer.from(text, 'utf8'))));
    const socket = new WebSocket(server.url);
    try {
      await next(socket, 'open');
      for (const size of SIZES) {
        const text = 'é'.repeat(Math.floor(size / 2)) + (size % 2 ? 'x' : '');
        const reply = next(socket, 'message');
        socket.send(text);
        assert.equal((await reply).data, text, `${size} bytes`);
      }
      const reply = next(socket, 'message');
      socket.send('日本語 ✓ 𝒳');
      assert.equal((await reply).data, '日本語 ✓ 𝒳');
    } finally {
      socket.close();
      server.close();
    }
  });

  it('joins a message sent in fragments and answers a ping with a pong', async () => {
    const seen = [];
    const server = await listen((socket, opcode, text) => {
      seen.push(opcode);
      if (text === 'go') {
        socket.write(serverFrame(9, Buffer.from('ping!')));
        socket.write(Buffer.concat([serverFrame(1, Buffer.from('hel'), false), serverFrame(0, Buffer.from('lo '), false), serverFrame(0, Buffer.from('wörld'))]));
      }
    });
    const socket = new WebSocket(server.url);
    try {
      await next(socket, 'open');
      const message = next(socket, 'message');
      socket.send('go');
      assert.equal((await message).data, 'hello wörld', 'three fragments, one message');
      await waitUntil(() => seen.includes(10));
      assert.deepEqual(seen, [1, 10], 'the text frame, then the pong');
    } finally {
      socket.close();
      server.close();
    }
  });

  it('reports a close from the server', async () => {
    const server = await listen((socket) => socket.end(serverFrame(8, Buffer.alloc(0))));
    const socket = new WebSocket(server.url);
    try {
      await next(socket, 'open');
      const closed = next(socket, 'close');
      socket.send('bye');
      await closed;
    } finally {
      server.close();
    }
  });

  it('fails with an error event, not a hang, when the server does not upgrade', async () => {
    const server = await listen(() => undefined, { upgrade: false });
    const socket = new WebSocket(server.url);
    try {
      const failure = next(socket, 'error');
      await failure;
    } finally {
      server.close();
    }
  });
});

/** Writes `source` as a test file in the scratch folder and returns its path. */
function testFile(name, source) {
  const file = path.join(SCRATCH, name);
  fs.writeFileSync(file, `'use strict';\n${source}\n`);
  return file;
}

/** Runs the files with the Node 20 runner and returns every event as `[type, name, nesting]`. */
function collect(files, timeout = WAIT_MS) {
  return new Promise((resolve) => {
    const events = [];
    const stream = run({ files, timeout });
    const top = new Set();
    const finish = (type) => (data) => {
      events.push([type, data.name, data.nesting, data.details.error && data.details.error.message]);
      if (data.nesting === 0) top.add(data.name);
      if (top.size === 1) setImmediate(() => resolve(events));
    };
    stream.on('test:pass', finish('pass'));
    stream.on('test:fail', finish('fail'));
  });
}

describe('Node 20 runner', () => {
  it('runs hooks in the order node:test does and gives afterEach the test outcome', async () => {
    const file = testFile('order.js', `
      const { describe, it, before, after, beforeEach, afterEach } = require('node:test');
      globalThis.LOG = [];
      describe('outer', () => {
        before(() => LOG.push('before'));
        beforeEach(() => LOG.push('beforeEach outer'));
        afterEach((t) => LOG.push('afterEach outer ' + t.name + ' ' + t.passed));
        after(() => LOG.push('after'));
        describe('inner', () => {
          beforeEach(() => LOG.push('beforeEach inner'));
          afterEach(() => LOG.push('afterEach inner'));
          it('passes', async () => LOG.push('test 1'));
          it('fails', async () => { throw new Error('boom'); });
        });
        it('second', () => LOG.push('test 2'));
      });
    `);
    const events = await collect([file]);
    assert.deepEqual(globalThis.LOG, [
      'before', 'beforeEach outer', 'beforeEach inner', 'test 1', 'afterEach inner', 'afterEach outer passes true',
      'beforeEach outer', 'beforeEach inner', 'afterEach inner', 'afterEach outer fails false',
      'beforeEach outer', 'test 2', 'afterEach outer second true', 'after',
    ]);
    assert.deepEqual(events.map(([type, name, nesting]) => `${type} ${nesting} ${name}`), [
      'pass 2 passes', 'fail 2 fails', 'fail 1 inner', 'pass 1 second', 'fail 0 outer',
    ]);
    assert.equal(events.find((e) => e[1] === 'fails')[3], 'boom');
  });

  it('fails a hung test after the bound and still runs the next one', async () => {
    const file = testFile('hang.js', `
      const { describe, it } = require('node:test');
      describe('hang', () => {
        it('never ends', () => new Promise(() => undefined));
        it('runs after', async () => undefined);
      });
    `);
    const events = await collect([file], 50);
    assert.match(events[0][3], /timed out after 50 ms/);
    assert.deepEqual(events.slice(1).map((e) => `${e[0]} ${e[1]}`), ['pass runs after', 'fail hang']);
  });

  it('skips the tests of a suite whose before hook fails, still runs after, and fails the suite', async () => {
    const file = testFile('before.js', `
      const { describe, it, before, after } = require('node:test');
      globalThis.LOG2 = [];
      describe('broken', () => {
        before(() => { throw new Error('no window'); });
        after(() => LOG2.push('after'));
        it('is skipped', () => LOG2.push('test'));
      });
    `);
    const events = await collect([file]);
    assert.deepEqual(globalThis.LOG2, ['after']);
    assert.deepEqual(events.map((e) => [e[0], e[1], e[3]]), [['fail', 'broken', 'no window']]);
  });

  it('reports a file that cannot be loaded as a failed top-level entry', async () => {
    const file = testFile('syntax.js', 'throw new Error("cannot load");');
    const events = await collect([file]);
    assert.deepEqual(events.map((e) => [e[0], e[2], e[3]]), [['fail', 0, 'cannot load']]);
  });
});

'use strict';
// A minimal WebSocket client (RFC 6455, text frames, no extensions, no dependency) for the DevTools socket, used when Node
// has no global `WebSocket`. VS Code 1.94 runs its extension host on Node 20.16, where the global exists only from Node 22; the
// suite runs in that host (docs/testing-e2e.md, "The floor"). The surface is the part of the browser API that cdp.js uses:
// `addEventListener('open' | 'message' | 'close' | 'error', fn, { once })`, `send(text)`, `close()`.
const crypto = require('crypto');
const http = require('http');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const OP = { CONTINUATION: 0, TEXT: 1, BINARY: 2, CLOSE: 8, PING: 9, PONG: 10 };
const FIN = 0x80;
const MASK = 0x80;
const LEN_16 = 126;
const LEN_64 = 127;
const MAX_16 = 0xffff;
const MASK_BYTES = 4;
const HANDSHAKE_TIMEOUT_MS = 10000;

/** One frame of `payload` for the opcode, masked as a client must (RFC 6455 section 5.3). O(n). */
function encode(opcode, payload) {
  const n = payload.length;
  const head = n < LEN_16 ? Buffer.alloc(2) : n <= MAX_16 ? Buffer.alloc(4) : Buffer.alloc(10);
  head[0] = FIN | opcode;
  if (n < LEN_16) head[1] = MASK | n;
  else if (n <= MAX_16) { head[1] = MASK | LEN_16; head.writeUInt16BE(n, 2); } else { head[1] = MASK | LEN_64; head.writeBigUInt64BE(BigInt(n), 2); }
  const key = crypto.randomBytes(MASK_BYTES);
  const body = Buffer.allocUnsafe(n);
  for (let i = 0; i < n; i += 1) body[i] = payload[i] ^ key[i % MASK_BYTES];
  return Buffer.concat([head, key, body]);
}

/**
 * The first complete frame in `buffer` as `{ fin, opcode, payload, size }`, or null when more bytes are needed. Server frames are
 * not masked. O(frame size).
 */
function decode(buffer) {
  if (buffer.length < 2) return null;
  let length = buffer[1] & ~MASK;
  let offset = 2;
  if (length === LEN_16) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === LEN_64) {
    if (buffer.length < 10) return null;
    length = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  if (buffer.length < offset + length) return null;
  return { fin: Boolean(buffer[0] & FIN), opcode: buffer[0] & 0x0f, payload: buffer.subarray(offset, offset + length), size: offset + length };
}

class WebSocket {
  constructor(url) {
    this.listeners = new Map();
    this.pending = Buffer.alloc(0);
    this.fragments = [];
    this.closed = false;
    const key = crypto.randomBytes(16).toString('base64');
    const target = new URL(url);
    const request = http.request({
      host: target.hostname, port: target.port, path: target.pathname + target.search, timeout: HANDSHAKE_TIMEOUT_MS,
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' },
    });
    request.once('upgrade', (response, socket, head) => {
      const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
      if (response.headers['sec-websocket-accept'] !== accept) return this.fail(new Error('bad Sec-WebSocket-Accept'), socket);
      this.socket = socket;
      socket.on('data', (chunk) => this.onData(chunk));
      socket.once('close', () => this.finish());
      socket.on('error', () => this.finish());
      this.emit('open', {});
      if (head.length) this.onData(head);
      return undefined;
    });
    request.once('response', (response) => this.fail(new Error(`no upgrade: HTTP ${response.statusCode}`)));
    request.once('timeout', () => request.destroy(new Error('handshake timed out')));
    request.once('error', (e) => this.fail(e));
    request.end();
  }

  addEventListener(type, listener, { once = false } = {}) {
    const list = this.listeners.get(type) || [];
    list.push({ listener, once });
    this.listeners.set(type, list);
  }

  emit(type, event) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter((entry) => !entry.once));
    for (const { listener } of list) listener(event);
  }

  fail(error, socket) {
    if (socket) socket.destroy();
    this.emit('error', { error });
    this.finish();
  }

  finish() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close', {});
  }

  onData(chunk) {
    this.pending = Buffer.concat([this.pending, chunk]);
    for (let frame = decode(this.pending); frame; frame = decode(this.pending)) {
      this.pending = this.pending.subarray(frame.size);
      this.onFrame(frame);
    }
  }

  onFrame({ fin, opcode, payload }) {
    if (opcode === OP.PING) this.socket.write(encode(OP.PONG, payload));
    else if (opcode === OP.CLOSE) this.close();
    else if (opcode === OP.TEXT || opcode === OP.BINARY || opcode === OP.CONTINUATION) {
      this.fragments.push(payload);
      if (!fin) return;
      const data = Buffer.concat(this.fragments).toString('utf8');
      this.fragments = [];
      this.emit('message', { data });
    }
  }

  send(text) {
    this.socket.write(encode(OP.TEXT, Buffer.from(text, 'utf8')));
  }

  close() {
    if (this.socket && !this.socket.destroyed) this.socket.end(encode(OP.CLOSE, Buffer.alloc(0)));
  }
}

module.exports = { WebSocket, encode, decode };

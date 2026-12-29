#!/usr/bin/env node
'use strict';
// Familiar approval hook, Node version (the protocol is described in src/core/hook-protocol.js). Node built-ins only, no dependency.
// usage: node familiar-hook.js <EventName> <spool folder> [<public key> [<seconds to wait> [<seconds of patience with no window> [<milliseconds to wait for an acknowledgement>]]]]
//
// The spool folder and the public key arrive as arguments, never through the environment: a session's own shell sees its environment, and
// a hook that took the folder from there could be fed a decision by that shell. A decision is printed only when its signature verifies
// under the public key (src/core/spool-auth.js); the private key stays in the extension host.
//
// With an acknowledgement bound (the terminal plugin passes one) the request is kept only while a window says it shows a card for it: the
// host writes a signed `ack/<id>` file, and without a valid one within the bound this ends with no output (reason `noack`), so a session nobody
// can answer (a script, `claude -p`, a terminal with no Familiar tab) is not held up. Once acknowledged, the wait is the one above.
//
// FAIL-OPEN: on every error, with no usable lease, and for a decision that does not verify, this exits 0 with no output, so the CLI shows its
// own dialog in the terminal. Only PermissionRequest ever waits; every other event only appends one metadata line.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_REQUEST = 64 * 1024 * 1024;
/** The decision text: it can repeat the whole request, so it is above MAX_REQUEST (LIMITS.DECISION_BYTES in src/core/hook-protocol.js is the same number). */
const MAX_DECISION = MAX_REQUEST + 1024 * 1024;
/** The base64 signature and the line break in front of the decision text. */
const SIGNATURE_LINE = 89;
const POLL_MS = 50;
const LEASE_CHECK_EVERY = 20;
/** How long one request waits for an answer. The CLI shows its own dialog meanwhile, so waiting costs the terminal user nothing. */
const DEFAULT_WAIT_S = 600;
/** A request that finds no window listening still waits when one was listening this recently (a window reload takes seconds). */
const RECENT_S = 120;
/** While no window listens, the wait ends after this long (the window may come back: a reload, a reopened tab). */
const DEFAULT_PATIENCE_S = 600;
const DECISION_PREFIX = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"';
const DOMAIN = 'familiar-decision-v2';
const ACK_DOMAIN = 'familiar-ack-v1';
const MAX_ACK = 256;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNATURE_B64 = /^[A-Za-z0-9+/]{86}==$/;
const KEY_B64 = /^[A-Za-z0-9+/]{40,120}={0,2}$/;

const kind = process.argv[2] || '';
const spool = process.argv[3] || '';
const publicKey = process.argv[4] || '';
const seconds = (arg, fallback) => (/^\d{1,6}$/.test(arg || '') ? Number(arg) : fallback);
const waitS = seconds(process.argv[5], DEFAULT_WAIT_S);
const patienceS = seconds(process.argv[6], DEFAULT_PATIENCE_S);
/** 0: no acknowledgement is needed (the request waits for a window that returns). */
const ackMs = seconds(process.argv[7], 0);
const t0 = `${Date.now()}000000`;
const parent = process.ppid;
let id = '-';
/** SHA-256 of the exact bytes written as the request file; the signed decision must name it. */
let digest = '';

/** Read all of stdin (at most `max` bytes are kept; the rest is drained), then call `done(buffer, truncated)`. */
function readStdin(max, done) {
  const chunks = [];
  let size = 0;
  let truncated = false;
  process.stdin.on('data', (chunk) => {
    if (size < max) chunks.push(chunk.subarray(0, max - size));
    size += chunk.length;
    if (size > max) truncated = true;
  });
  process.stdin.on('end', () => done(Buffer.concat(chunks), truncated));
  process.stdin.on('error', () => done(Buffer.alloc(0), true));
}

function quit() {
  process.exit(0);
}

function log(what, extra = {}) {
  try {
    const line = JSON.stringify({ v: 1, t: Number(t0), id, pid: process.pid, ev: kind, what, ...extra });
    fs.appendFileSync(path.join(spool, 'events.jsonl'), `${line}\n`);
  } catch {
    // Logging is best effort.
  }
}

/** True when the spool folder is a real folder owned by this user. */
function folderOk() {
  try {
    const st = fs.lstatSync(spool);
    if (!st.isDirectory() || st.isSymbolicLink()) return false;
    return typeof process.getuid !== 'function' || st.uid === process.getuid();
  } catch {
    return false;
  }
}

/** The expiry (epoch seconds) of every window lease in `lease/`: one small file per window, rewritten by that window while it listens. */
function leaseExpiries() {
  const out = [];
  let names = [];
  try {
    names = fs.readdirSync(path.join(spool, 'lease'));
  } catch {
    return out;
  }
  for (const name of names) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) continue;
    try {
      const text = fs.readFileSync(path.join(spool, 'lease', name), 'utf8').trim();
      if (/^\d{1,15}$/.test(text)) out.push(Number(text));
    } catch {
      // A lease that is being replaced: the next look sees it.
    }
  }
  return out;
}

const nowS = () => Math.floor(Date.now() / 1000);
const leaseFresh = () => leaseExpiries().some((expiry) => expiry > nowS());
const leaseRecent = () => leaseExpiries().some((expiry) => expiry > nowS() - RECENT_S);

function state(buffer) {
  let payload = {};
  try {
    payload = JSON.parse(buffer.toString('utf8'));
  } catch {
    payload = {};
  }
  const extra = {};
  if (typeof payload.session_id === 'string' && SESSION_ID.test(payload.session_id)) extra.session = payload.session_id;
  if (typeof payload.tool_name === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(payload.tool_name)) extra.tool = payload.tool_name;
  if (typeof payload.permission_mode === 'string' && /^[A-Za-z]{1,40}$/.test(payload.permission_mode)) extra.mode = payload.permission_mode;
  if (typeof payload.agent_id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(payload.agent_id)) extra.agent = payload.agent_id;
  log('state', extra);
  quit();
}

function wait(buffer) {
  id = `${t0}-${process.pid}`;
  const req = path.join(spool, 'req', `${id}.json`);
  const tmp = path.join(spool, 'req', `.${id}.tmp`);
  const dec = path.join(spool, 'dec', id);
  const ack = path.join(spool, 'ack', id);
  const cancel = path.join(spool, 'cancel', id);
  let ended = false;
  let timer;
  const end = (reason, output) => {
    if (ended) return;
    ended = true;
    clearInterval(timer);
    for (const file of [req, cancel, ack]) {
      try {
        fs.unlinkSync(file);
      } catch {
        // Already gone.
      }
    }
    log('end', { reason });
    if (output) process.stdout.write(`${output}\n`, quit);
    else quit();
  };
  // Listen before the request can be seen: a signal that came right after it would otherwise kill the hook and leave the request behind.
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => end('term'));
  try {
    for (const sub of ['req', 'dec', 'cancel']) fs.mkdirSync(path.join(spool, sub), { recursive: true });
    digest = crypto.createHash('sha256').update(buffer).digest('hex');
    fs.writeFileSync(tmp, buffer, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, req);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // Nothing to clean.
    }
    quit();
  }
  log('request');
  const deadline = Date.now() + waitS * 1000;
  let ticks = 0;
  let leaseLostAt;
  let acked = ackMs === 0;
  const ackDeadline = Date.now() + ackMs;
  timer = setInterval(() => {
    if (fs.existsSync(dec)) {
      const output = takeDecision(dec);
      return end(output ? 'decided' : 'cancelled', output);
    }
    if (fs.existsSync(cancel)) return end('cancelled');
    if (!acked) {
      acked = ackValid(ack);
      if (!acked && Date.now() >= ackDeadline) return end('noack');
    }
    ticks += 1;
    if (ticks % LEASE_CHECK_EVERY === 0) {
      if (process.ppid !== parent) return end('term');
      if (leaseFresh()) leaseLostAt = undefined;
      else if (leaseLostAt === undefined) leaseLostAt = Date.now();
      else if (Date.now() - leaseLostAt >= patienceS * 1000) return end('lease');
    }
    if (Date.now() >= deadline) return end('timeout');
    return undefined;
  }, POLL_MS);
}

/** True when `file` holds a valid acknowledgement of this request: a small regular file of this user whose one line is the host's signature of its id and digest. */
function ackValid(file) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > MAX_ACK || (typeof process.getuid === 'function' && st.uid !== process.getuid())) return false;
    const signature = fs.readFileSync(file, 'utf8').trim();
    if (!KEY_B64.test(publicKey) || !SIGNATURE_B64.test(signature)) return false;
    const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(`${ACK_DOMAIN}\n${id}\n${digest}`, 'utf8'), key, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

/** True when `signature` is a valid signature of `text` for this request (its id and the digest of the bytes written) under the public key argument. Same message as src/core/spool-auth.js. */
function verified(text, signature) {
  if (!KEY_B64.test(publicKey) || !SIGNATURE_B64.test(signature)) return false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(`${DOMAIN}\n${id}\n${digest}\n${text}`, 'utf8'), key, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

/**
 * The decision text of the decision file when its first line is a valid signature of the rest, the rest starts with the fixed prefix, is at
 * most MAX_DECISION bytes and is one of the two behaviours; else undefined (the hook then falls open). The file is removed.
 */
function takeDecision(file) {
  let content;
  try {
    const st = fs.lstatSync(file);
    const mine = typeof process.getuid !== 'function' || st.uid === process.getuid();
    if (st.isFile() && mine && st.size <= SIGNATURE_LINE + MAX_DECISION) content = fs.readFileSync(file, 'utf8');
    fs.unlinkSync(file);
    if (!content) return undefined;
    const at = content.indexOf('\n');
    if (at < 0) return undefined;
    const text = content.slice(at + 1).trim();
    if (!verified(text, content.slice(0, at)) || !text.startsWith(DECISION_PREFIX)) return undefined;
    const value = JSON.parse(text);
    const behavior = value && value.hookSpecificOutput && value.hookSpecificOutput.decision && value.hookSpecificOutput.decision.behavior;
    return behavior === 'allow' || behavior === 'deny' ? text : undefined;
  } catch {
    return undefined;
  }
}

process.on('uncaughtException', quit);
if (!spool || !folderOk()) {
  readStdin(0, quit);
} else if (kind !== 'PermissionRequest') {
  // Log only while a window listens (or listened a moment ago): with no window the log would only grow.
  readStdin(MAX_REQUEST, (buffer) => (leaseFresh() || leaseRecent() ? state(buffer) : quit()));
} else if (!KEY_B64.test(publicKey) || !(leaseFresh() || leaseRecent())) {
  readStdin(0, quit);
} else {
  readStdin(MAX_REQUEST, (buffer, truncated) => (truncated ? quit() : wait(buffer)));
}

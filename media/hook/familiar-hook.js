#!/usr/bin/env node
'use strict';
// Familiar approval hook, Node version: the same protocol as familiar-hook.sh (described in src/core/hook-protocol.js), for Windows
// and for machines whose shell lacks `date +%N` or a fractional `sleep`. Node built-ins only, no dependency.
// usage: node familiar-hook.js <EventName>        env: FAMILIAR_SPOOL (spool folder)  FAMILIAR_WAIT (seconds to wait, default 45)
//
// FAIL-OPEN: on every error, and whenever there is no fresh lease, this exits 0 with no output, so the CLI shows its own dialog in
// the terminal. Only PermissionRequest ever waits; every other event only appends one metadata line.
const fs = require('fs');
const path = require('path');

const MAX_REQUEST = 64 * 1024 * 1024;
const MAX_DECISION = 65536;
const POLL_MS = 50;
const LEASE_CHECK_EVERY = 20;
const DEFAULT_WAIT_S = 45;
const DECISION_PREFIX = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"';
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const kind = process.argv[2] || '';
const spool = process.env.FAMILIAR_SPOOL || '';
const waitS = /^\d{1,6}$/.test(process.env.FAMILIAR_WAIT || '') ? Number(process.env.FAMILIAR_WAIT) : DEFAULT_WAIT_S;
const t0 = `${Date.now()}000000`;
let id = '-';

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

function leaseFresh() {
  try {
    const text = fs.readFileSync(path.join(spool, 'lease'), 'utf8').trim();
    return /^\d{1,15}$/.test(text) && Number(text) > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function state(buffer) {
  let payload = {};
  try {
    payload = JSON.parse(buffer.toString('utf8'));
  } catch {
    payload = {};
  }
  const extra = {};
  if (typeof payload.session_id === 'string' && SESSION_ID.test(payload.session_id)) extra.session = payload.session_id;
  if (typeof payload.tool_name === 'string' && payload.tool_name.length <= 200) extra.tool = payload.tool_name;
  if (typeof payload.permission_mode === 'string' && /^[A-Za-z]{1,40}$/.test(payload.permission_mode)) extra.mode = payload.permission_mode;
  log('state', extra);
  quit();
}

function wait(buffer) {
  id = `${t0}-${process.pid}`;
  const req = path.join(spool, 'req', `${id}.json`);
  const tmp = path.join(spool, 'req', `.${id}.tmp`);
  const dec = path.join(spool, 'dec', id);
  const cancel = path.join(spool, 'cancel', id);
  try {
    for (const sub of ['req', 'dec', 'cancel']) fs.mkdirSync(path.join(spool, sub), { recursive: true });
    fs.writeFileSync(tmp, buffer);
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
  let ended = false;
  let timer;
  const end = (reason, output) => {
    if (ended) return;
    ended = true;
    clearInterval(timer);
    for (const file of [req, cancel]) {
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
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => end('term'));
  const deadline = Date.now() + waitS * 1000;
  let ticks = 0;
  timer = setInterval(() => {
    if (fs.existsSync(dec)) {
      const output = takeDecision(dec);
      return end(output ? 'decided' : 'cancelled', output);
    }
    if (fs.existsSync(cancel)) return end('cancelled');
    ticks += 1;
    if (ticks % LEASE_CHECK_EVERY === 0 && !leaseFresh()) return end('lease');
    if (Date.now() >= deadline) return end('timeout');
    return undefined;
  }, POLL_MS);
}

/** The decision file's text when it is a valid decision of at most MAX_DECISION bytes, else undefined (the hook then falls open). The file is removed. */
function takeDecision(file) {
  let text;
  try {
    if (fs.statSync(file).size <= MAX_DECISION) text = fs.readFileSync(file, 'utf8').trim();
    fs.unlinkSync(file);
    const value = text && text.startsWith(DECISION_PREFIX) ? JSON.parse(text) : undefined;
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
  readStdin(MAX_REQUEST, (buffer) => state(buffer));
} else if (!leaseFresh()) {
  readStdin(0, quit);
} else {
  // A request too large to show as a card is not sent: the terminal dialog stays.
  readStdin(MAX_REQUEST, (buffer, truncated) => (truncated ? quit() : wait(buffer)));
}

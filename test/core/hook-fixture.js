'use strict';
// Shared setup of the approval hook tests: a spool folder under <repo>/.cache, request payloads in the shape the CLI sends, and a runner
// that starts one hook program as a child process with a hard time limit (every spawn has a timeout).
const fs = require('fs');
const path = require('path');
const { spawn } = require('node:child_process');
const { tempDir } = require('./helpers');
const spoolAuth = require('../../src/core/spool-auth');
const { HookSpool } = require('../../src/core/hook-spool');

const HOOK_DIR = path.resolve(__dirname, '..', '..', 'media', 'hook');
const SESSION = '11111111-1111-4111-8111-111111111111';
const NODE = Object.freeze({ name: 'node', command: process.execPath, file: path.join(HOOK_DIR, 'familiar-hook.js'), enabled: true });
const SH = Object.freeze({ name: 'sh', command: '/bin/sh', file: path.join(HOOK_DIR, 'familiar-hook.sh'), enabled: process.platform !== 'win32' });
/** The two programs: node waits for a decision and logs; sh only logs. */
const PROGRAMS = Object.freeze([NODE, SH]);

/** A key pair for the signed decisions of a test (made once). */
const KEYS = spoolAuth.generateKeys();
const SIGNER = spoolAuth.signerOf(KEYS);

/**
 * A spool folder (mode 0700) with its sub folders and, unless `lease` is false, the lease of one window that expires in `lease` seconds
 * (negative: expired that long ago).
 */
function makeSpool({ lease = 30 } = {}) {
  const dir = tempDir('test-hook-');
  fs.chmodSync(dir, 0o700);
  for (const sub of ['req', 'dec', 'cancel', 'lease', 'ack']) fs.mkdirSync(path.join(dir, sub), { recursive: true, mode: 0o700 });
  if (lease !== false) fs.writeFileSync(path.join(dir, 'lease', 'w1'), `${Math.floor(Date.now() / 1000) + lease}\n`);
  return dir;
}

/**
 * The extension's side of `spool` for a test: a HookSpool that signs with the test keys and was not started (no lease, no timers). Use
 * `readRequest(id)` then `answer(id, json, digest, stamp)`, as the host does, or `answerOf` for both.
 */
const writerOf = (spool, signer = SIGNER) => new HookSpool(spool, { signer, windowId: 'writer' });

/** Read the request file once and answer it with `json`, as the host does (digest and stamp of what it read). Resolves 'written' or 'lost'. */
async function answerOf(spool, id, json, signer = SIGNER) {
  const writer = writerOf(spool, signer);
  const found = await writer.readRequest(id);
  return writer.answer(id, json, found.digest, found.stamp);
}

/** The JSON a PermissionRequest hook gets on stdin. */
const payload = (extra = {}) => JSON.stringify({
  session_id: SESSION, transcript_path: '/x/t.jsonl', cwd: path.resolve('/work/p'), permission_mode: 'default', hook_event_name: 'PermissionRequest',
  tool_name: 'Bash', tool_input: { command: 'ls' }, ...extra,
});

/**
 * Run `program` for event `kind`. Resolves `{ code, signal, stdout, ms, child }` when it exits; `onStart(child)` runs right after the spawn
 * (to send a signal or write files while it waits). The child is killed after `limitMs` whatever happens.
 */
function runHook(program, kind, { spool, key = KEYS.publicKey, wait, patience, ack, stdin = '', env = {}, limitMs = 15000, onStart } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const args = [program.file, kind];
    if (spool !== undefined) args.push(spool);
    if (program.name === 'node' && spool !== undefined) args.push(key === null ? '' : key, ...(wait !== undefined || ack !== undefined ? [String(wait === undefined ? 600 : wait)] : []), ...(patience !== undefined || ack !== undefined ? [String(patience === undefined ? 600 : patience)] : []), ...(ack !== undefined ? [String(ack)] : []));
    const child = spawn(program.command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], timeout: limitMs, killSignal: 'SIGKILL' });
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code, signal, stdout, ms: Date.now() - started, child }));
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
    if (onStart) onStart(child);
  });
}

/** Resolves when `check()` is truthy; rejects after `limitMs`. Polls every 10 ms. */
async function until(check, what, limitMs = 8000) {
  const end = Date.now() + limitMs;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** The request files now in `spool`. */
const requests = (spool) => fs.readdirSync(path.join(spool, 'req')).filter((n) => n.endsWith('.json') && !n.startsWith('.'));

/** The lines of the events file, parsed. */
function events(spool) {
  try {
    return fs.readFileSync(path.join(spool, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

module.exports = { HOOK_DIR, SESSION, NODE, SH, PROGRAMS, KEYS, SIGNER, makeSpool, writerOf, answerOf, payload, runHook, until, requests, events };

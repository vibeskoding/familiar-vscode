'use strict';
// Shared fixtures of the core tests. Every fake Claude config folder lives under `<repo>/.cache/`, never in a system
// temp folder and never in the real `~/.claude`.
const fs = require('fs');
const path = require('path');
const { removeTreeBestEffort } = require('../support/remove-tree');
const { alive } = require('../../src/core/host');

const REPO = path.resolve(__dirname, '..', '..');
const CACHE = path.join(REPO, '.cache');
const created = [];

/** True when `dir` lies below `<repo>/.cache`. */
function isUnderCache(dir) {
  const rel = path.relative(CACHE, path.resolve(dir));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** The `skip` of a test that needs the approval hook: a reason on Windows, where `hook-settings.js` builds none, else false. */
const NO_APPROVAL_HOOK = process.platform === 'win32' && 'the approval hook is not available on Windows (src/core/hook-settings.js)';

/** A fresh empty folder under `<repo>/.cache` (the only place tests may create files); remove it with `cleanup`. */
function tempDir(prefix = 'test-core-') {
  fs.mkdirSync(CACHE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(CACHE, prefix));
  if (!isUnderCache(dir)) throw new Error(`test folder outside .cache: ${dir}`);
  created.push(dir);
  return dir;
}

/** Removes the folders this test file created (and only those). */
function cleanup() {
  while (created.length) removeTreeBestEffort(created.pop());
}

/** Every folder created so far. */
function createdDirs() {
  return [...created];
}

/** Write `lines` (objects or strings) as a JSONL file, creating its folder; `mtime` (ms) is applied when given. */
function writeJsonl(file, lines, mtime) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + (lines.length ? '\n' : ''));
  if (mtime !== undefined) fs.utimesSync(file, mtime / 1000, mtime / 1000);
}

const user = (text, extra = {}) => ({ type: 'user', message: { role: 'user', content: text }, ...extra });
const assistant = (text, extra = {}) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, ...extra });

/**
 * A fake process id for a process table test: `n` (a small logical number) maps to a pid that is not this process, not its parent
 * and not alive, so no code that compares a pid with `process.pid` (`AgentsSource.mark`: a parent equal to it is "this window's
 * panel") can be fooled by the pid the runner happened to get. Same `n`, same pid; different `n`, different pid. O(1) per call.
 */
const FAKE_PID_BASE = 5000000;
function fakePid(n) {
  let offset = FAKE_PID_BASE;
  const clashes = (pid) => pid === process.pid || pid === process.ppid || alive(pid);
  while (clashes(offset + n)) offset += 1000;
  return offset + n;
}

module.exports = { REPO, CACHE, NO_APPROVAL_HOOK, fakePid, isUnderCache, tempDir, cleanup, createdDirs, writeJsonl, user, assistant };

'use strict';
// Shared fixtures of the core tests. Every fake Claude config folder lives under `<repo>/.cache/`, never in a system
// temp folder and never in the real `~/.claude`.
const fs = require('fs');
const path = require('path');
const { removeTreeBestEffort } = require('../support/remove-tree');

const REPO = path.resolve(__dirname, '..', '..');
const CACHE = path.join(REPO, '.cache');
const created = [];

/** True when `dir` lies below `<repo>/.cache`. */
function isUnderCache(dir) {
  const rel = path.relative(CACHE, path.resolve(dir));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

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

module.exports = { REPO, CACHE, isUnderCache, tempDir, cleanup, createdDirs, writeJsonl, user, assistant };

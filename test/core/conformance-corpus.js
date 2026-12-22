'use strict';
// Loader and observer for the pinned conformance corpus (test/fixtures/conformance, format: its README and the source
// repository's conformance/FORMAT.md). Adapted from the MIT-licensed node runner of familiar-mobile (Vibeskoding).
// Cost: O(bytes of the cases and fixtures read); every file is capped at MAX_FILE_BYTES.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', 'fixtures', 'conformance');
const MAX_FILE_BYTES = 1024 * 1024;
const COVERED_DIRS = ['cases', 'fixtures'];
const DIRECTIVES = new Set(['$file', '$json']);

// Language-neutral error codes of the corpus, by the message of the error our code throws.
const ERROR_CODES = [
  [/did not return valid JSON/, 'invalid-json'],
  [/did not return an array/, 'not-array'],
  [/Not a valid session id/, 'invalid-session-id'],
  [/name cannot be empty/, 'empty-name'],
];

// What the pinned corpus holds, recounted from its files by the tests. Update all three together with the README of the
// corpus folder when a new corpus is adopted.
// PROVISIONAL (2026-12-22): the corpus of familiar-mobile main 45f90ba; it moves once more (a workingClock function and one more digestBlock case are queued), pin only the final one.
const PINNED = { corpusSha256: '475db32a5c3192f18c11a6de392cbbfed3217133f596686ee806b9cdc0a1149d', suites: 14, cases: 830 };

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** `rel` below the corpus root as a regular file of at most MAX_FILE_BYTES; throws on `..`, absolute paths and other files. */
function fixturePath(rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || path.isAbsolute(rel)) throw new Error(`bad fixture path: ${JSON.stringify(rel)}`);
  const full = path.resolve(ROOT, rel);
  const inside = path.relative(ROOT, full);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error(`fixture path leaves the corpus: ${rel}`);
  const stat = fs.statSync(full, { throwIfNoEntry: false });
  if (!stat || !stat.isFile()) throw new Error(`fixture is not a file: ${rel}`);
  if (stat.size > MAX_FILE_BYTES) throw new Error(`fixture over ${MAX_FILE_BYTES} bytes: ${rel}`);
  return full;
}

/** Replaces `{"$file": p}` by the UTF-8 text of p and `{"$json": p}` by its parsed JSON, anywhere in `value`. */
function resolveDirectives(value) {
  if (Array.isArray(value)) return value.map(resolveDirectives);
  if (value === null || typeof value !== 'object') return value;
  const keys = Object.keys(value);
  const reserved = keys.filter((k) => k.startsWith('$'));
  if (!reserved.length) return Object.fromEntries(keys.map((k) => [k, resolveDirectives(value[k])]));
  if (keys.length !== 1 || !DIRECTIVES.has(reserved[0])) throw new Error(`unknown or mixed directive: ${keys.join(',')}`);
  const text = fs.readFileSync(fixturePath(value[reserved[0]]), 'utf8');
  return reserved[0] === '$file' ? text : JSON.parse(text);
}

/** Every suite of cases/, sorted by function name, with resolved inputs and expectations. */
function loadCorpus() {
  return fs.readdirSync(path.join(ROOT, 'cases')).filter((f) => f.endsWith('.json')).sort().map((file) => {
    const doc = JSON.parse(fs.readFileSync(fixturePath(`cases/${file}`), 'utf8'));
    const cases = doc.cases.map((c) => ({ id: c.id, description: c.description || '', input: resolveDirectives(c.input), expect: resolveDirectives(c.expect) }));
    return { function: doc.function, cases };
  });
}

/** The result of `fn(...input)` as a corpus expectation: `{ok}` (undefined becomes null) or `{error: code}`; other errors are rethrown. */
function observe(fn, input) {
  try {
    const result = fn(...input);
    return { ok: result === undefined ? null : result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const hit = ERROR_CODES.find(([pattern]) => pattern.test(message));
    if (!hit) throw err;
    return { error: hit[1] };
  }
}

/** POSIX-style relative paths of every file below cases/ and fixtures/, sorted. */
function listCovered() {
  const found = [];
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else found.push(child);
    }
  };
  for (const dir of COVERED_DIRS) walk(dir);
  return found.sort();
}

/** SHA-256 over the sorted `<sha256>  <path>\n` lines, the format of `sha256sum` (FORMAT.md, MANIFEST.json). */
function corpusDigest(files) {
  return sha256(files.map((f) => `${f.sha256}  ${f.path}\n`).join(''));
}

module.exports = { ROOT, PINNED, loadCorpus, observe, listCovered, corpusDigest, sha256 };

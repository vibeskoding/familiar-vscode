'use strict';
// The record of the real-CLI contract test (dialog-contract.js) and the preflight check of it: while the key route defaults to on, a release
// needs a passing run of every dialog kind for every CLI version the signatures list, made with the signature code as it is now.
// Time O(size of the files).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { SIGNED_VERSIONS } = require('../../src/core/dialog-signatures');
const { shapesObserved } = require('../../src/core/waiting-hint');
const { localClosure } = require('./local-closure');

const ROOT = path.resolve(__dirname, '..', '..');
const RECORD_FILE = 'tools/release/dialog-contract.json';
const KINDS = Object.freeze(['bash', 'read', 'fetch', 'write', 'plan', 'question', 'subagent', 'multiline', 'always', 'pane', 'panel']);
/** What the panel case loads besides code. */
const PANEL_MOD = Object.freeze(['.claude-plugin/plugin.json', 'hooks/hooks.json', 'hooks/register.jsx'].map((file) => `test/fixtures/plugin-panel-mod/${file}`));
/** A change to any of these files makes an earlier run worthless: the screen reader, the matcher, the test and all they load. */
// With the installed emulator's own manifest, so another version of it needs a new run.
const COVERED = Object.freeze([...localClosure(['src/core/dialog-reader.js', 'src/core/attach-plan.js', 'tools/release/dialog-contract.js']), ...PANEL_MOD, 'node_modules/@xterm/headless/package.json']);

const readFile = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined);

/** The sha256 of the covered files (line endings normalised, so a Windows checkout gives the same value). */
function codeDigest(root = ROOT, read = readFile) {
  const hash = crypto.createHash('sha256');
  for (const file of COVERED) hash.update(`${file}\n${String(read(path.join(root, file))).replace(/\r\n/g, '\n')}\n`);
  return hash.digest('hex');
}

/** True when `result` lets `kind` pass: only the panel may be skipped, for a CLI version that has none, and says why. */
const passes = (kind, result) => result === 'pass' || (kind === 'panel' && String(result).startsWith('skipped: '));

function recordsOf(root, read) {
  try {
    const parsed = JSON.parse(read(path.join(root, RECORD_FILE)));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Write the passing run of `version` (`results` per kind) next to the earlier ones. */
function writeRecord(version, results, { root = ROOT, now = new Date() } = {}) {
  const records = recordsOf(root, readFile);
  records[version] = { date: now.toISOString().slice(0, 10), platform: process.platform, code: codeDigest(root), kinds: results };
  fs.writeFileSync(path.join(root, RECORD_FILE), `${JSON.stringify(records, null, 2)}\n`);
}

/** What is wrong with the record, one line each; empty when every listed version passed with this code. `read` and `versions` are test seams. */
function recordProblems({ root = ROOT, read = readFile, versions = SIGNED_VERSIONS } = {}) {
  const records = recordsOf(root, read);
  const digest = codeDigest(root, read);
  const rerun = 'run node tools/release/dialog-contract.js with that CLI version and commit the record';
  return versions.flatMap((version) => {
    const record = records[version];
    if (!shapesObserved(version)) return [`CLI ${version} has dialog signatures but lies outside the range of the key table`];
    if (!record) return [`no real-CLI contract test is recorded for CLI ${version} in ${RECORD_FILE}; ${rerun}`];
    if (record.code !== digest) return [`the real-CLI contract test of CLI ${version} was run on other signature code; ${rerun}`];
    const failed = KINDS.filter((kind) => !passes(kind, record.kinds && record.kinds[kind]));
    return failed.length ? [`the real-CLI contract test of CLI ${version} did not pass for: ${failed.join(', ')}; ${rerun}`] : [];
  });
}

module.exports = { recordProblems, writeRecord, codeDigest, passes, RECORD_FILE, KINDS, COVERED };

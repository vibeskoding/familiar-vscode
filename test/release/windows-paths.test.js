'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { checkWindowsPaths, strictArguments, unixFolders } = require('../../tools/release/windows-paths');

const SOURCE = `
async function planDelete({ configDir, cwd, jobIds = [] }) {
  if (!ids.isAbsolutePath(configDir)) throw new Error('no');
  if (!ids.isAbsolutePath(cwd)) throw new Error('no');
}
function checkPlan(plan) {
  if (!plan || !ids.isAbsolutePath(plan.cwd)) throw new Error('no');
}
function safeJoin(base, parts, p = path) {
  if (!isAbsolutePath(base, p)) {
    throw new Error('no');
  }
}
function relativeInside(cwd) {
  if (!ids.isAbsolutePath(cwd)) return '';
}
`;
const strict = strictArguments([SOURCE]);
const hits = (text) => unixFolders(text, strict).map((h) => `${h.line} ${h.call} ${h.literal}`);

test('the functions that throw on a folder that is not absolute are read from the source; one that only answers is not listed', () => {
  assert.deepEqual([...strict.keys()], ['planDelete', 'checkPlan', 'safeJoin']);
});

test('a Unix-only folder is reported: a property, a shorthand, a constant, a positional argument, a later line', () => {
  assert.deepEqual(hits("trash.planDelete({ configDir, cwd: '/w' })"), ["1 planDelete '/w'"]);
  assert.deepEqual(hits("const cwd = '/w/repo';\nplanDelete({\n  configDir: \"/c\",\n  cwd,\n})"), ['2 planDelete "/c"', "2 planDelete '/w/repo'"]);
  assert.deepEqual(hits("const HOME = '/home/u';\nplanDelete({ configDir: HOME })"), ["2 planDelete '/home/u'"]);
  assert.deepEqual(hits('checkPlan({ cwd: `/ü/${x}` })'), ['1 checkPlan `/ü/${x}`']);
  assert.deepEqual(hits("safeJoin('/base', ['a, b)'])"), ["1 safeJoin '/base'"]);
});

test('not reported: a resolved, relative, Windows or share path, a chosen flavour, another function, a test that Windows skips', () => {
  for (const text of [
    "planDelete({ configDir: f.cfg, cwd: path.resolve('/w') })",
    "planDelete({ configDir: 'relative', cwd: 'C:\\\\w' })",
    "planDelete({ configDir: '//server/share', cwd: f.cwd })",
    "planDelete({ note: '/w', ...extra })",
    "safeJoin('/base', ['x'], path.posix)",
    "safeJoin('/base', ['x'], px)",
    "relativeInside('/w')",
    "new Session({ cwd: '/w' })",
    "const sample = \"planDelete({ configDir: '/c' })\";",
    "// planDelete({ configDir: '/c' })",
    "\ntest('posix only', { skip: process.platform === 'win32' }, () => {\n  checkPlan({ cwd: '/w' });\n});",
    "\ntest('private install', { skip: !POSIX }, () => {\n  checkPlan({ cwd: '/w' });\n});",
  ]) assert.deepEqual(hits(text), [], text);
  assert.deepEqual(hits("\ntest('skipped', { skip: !POSIX }, () => {});\ntest('runs', () => {\n  checkPlan({ cwd: '/w' });\n});"), ["4 checkPlan '/w'"], 'the skip of the test before does not count');
});

test('this tree has no such folder, and the source still has functions the check knows', () => {
  assert.deepEqual(checkWindowsPaths(), []);
});

test('the preflight runs this check on every push', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'tools', 'release', 'preflight.js'), 'utf8');
  assert.match(source, /\n {2}checkWindowsPaths\(\)\.forEach\(fail\);/);
});

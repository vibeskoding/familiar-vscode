'use strict';
// `claudePath()` runs before every CLI call, so it must never touch the disk (audit B3, 2026-12-22): a dead PATH entry or a setting that
// points at an unreachable share would otherwise stall the extension host that every extension shares.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake } = require('./fake-vscode');

const tick = () => new Promise((r) => setImmediate(r));

function load(settings) {
  const fake = createFake({ settings });
  const hook = installFake(fake);
  const editor = require('../../src/vscode/editor');
  return { editor, done: () => hook.uninstall() };
}

/** Runs `fn` with every synchronous existence and stat call counted. */
function countingDisk(fn) {
  const names = ['existsSync', 'statSync', 'lstatSync', 'accessSync'];
  const originals = names.map((n) => fs[n]);
  const seen = [];
  names.forEach((n, i) => { fs[n] = (...args) => { seen.push([n, String(args[0])]); return originals[i](...args); }; });
  try {
    fn();
  } finally {
    names.forEach((n, i) => { fs[n] = originals[i]; });
  }
  return seen;
}

test('with no setting: 1,000 calls make no synchronous disk call, and the program is found once in the background', async () => {
  const t = load({});
  try {
    const seen = countingDisk(() => { for (let i = 0; i < 1000; i += 1) t.editor.claudePath(); });
    assert.deepEqual(seen, []);
    await t.editor.warmClaudePath();
    assert.deepEqual(countingDisk(() => t.editor.claudePath()), []);
  } finally {
    t.done();
  }
});

test('with an absolute setting: no synchronous disk call; a file that is not there is refused after the background check, and a setting change asks again', async () => {
  const missing = path.resolve('no-such-claude-program');
  const t = load({ 'familiar.claudePath': process.execPath });
  try {
    assert.deepEqual(countingDisk(() => { for (let i = 0; i < 1000; i += 1) assert.equal(t.editor.claudePath(), process.execPath); }), []);
  } finally {
    t.done();
  }
  const gone = load({ 'familiar.claudePath': missing });
  try {
    assert.equal(gone.editor.claudePath(), missing, 'not refused until the background check has answered');
    for (let i = 0; i < 50; i += 1) await tick();
    await new Promise((r) => setTimeout(r, 50));
    assert.throws(() => gone.editor.claudePath(), (e) => e.code === 'ENOENT' && /familiar\.claudePath/.test(e.message));
    gone.editor.forgetClaudePath();
    assert.equal(gone.editor.claudePath(), missing, 'asked again after a change');
  } finally {
    gone.done();
  }
});

test('a relative setting is refused at once (it never reaches the disk)', () => {
  const t = load({ 'familiar.claudePath': 'claude' });
  try {
    assert.deepEqual(countingDisk(() => assert.throws(() => t.editor.claudePath(), (e) => e.code === 'ENOENT')), []);
  } finally {
    t.done();
  }
});

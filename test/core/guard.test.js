'use strict';
// Guards for the core tests themselves: every fake Claude config folder is created through helpers.tempDir, which
// only ever hands out folders below `<repo>/.cache/`, so a test can never touch the real `~/.claude` or a system
// temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');

test.after(h.cleanup);

test('tempDir hands out folders below <repo>/.cache and cleanup removes only those', () => {
  const marker = path.join(h.CACHE, 'guard-keep-me');
  fs.mkdirSync(marker, { recursive: true });
  const a = h.tempDir();
  const b = h.tempDir('test-other-');
  for (const dir of [a, b]) {
    assert.ok(h.isUnderCache(dir), dir);
    assert.ok(path.isAbsolute(dir));
    assert.ok(fs.statSync(dir).isDirectory());
  }
  assert.notEqual(a, b);
  assert.deepEqual(h.createdDirs().filter((d) => d === a || d === b), [a, b]);
  h.cleanup();
  assert.equal(fs.existsSync(a), false);
  assert.equal(fs.existsSync(b), false);
  assert.equal(fs.existsSync(marker), true, 'a folder this test file did not create is left alone');
  fs.rmSync(marker, { recursive: true });
});

test('isUnderCache: true and false positives', () => {
  assert.equal(h.isUnderCache(path.join(h.CACHE, 'x')), true);
  assert.equal(h.isUnderCache(path.join(h.CACHE, 'x', '..', 'y')), true);
  assert.equal(h.isUnderCache(h.CACHE), false, 'the cache folder itself is not a test folder');
  assert.equal(h.isUnderCache(path.join(h.CACHE, '..', 'x')), false);
  assert.equal(h.isUnderCache(`${h.CACHE}-sibling`), false);
  assert.equal(h.isUnderCache(path.join(h.REPO, 'test')), false);
  assert.equal(h.isUnderCache(path.join(require('os').homedir(), '.claude')), false);
  assert.equal(h.isUnderCache(path.parse(h.REPO).root), false);
});

test('no core test creates folders outside the helper, and .cache is git-ignored', () => {
  const dir = __dirname;
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.js') && n !== 'helpers.js' && n !== 'guard.test.js')) {
    const source = fs.readFileSync(path.join(dir, name), 'utf8');
    assert.ok(!/os\.tmpdir\(|mkdtemp(Sync)?\(/.test(source), `${name} must create folders with helpers.tempDir`);
    assert.ok(!/CLAUDE_CONFIG_DIR\s*=[^=]/.test(source), `${name} must not set CLAUDE_CONFIG_DIR`);
    assert.ok(!/homedir\(\)[^\n]*['"]\.claude['"]/.test(source), `${name} must not point at the real home config folder`);
  }
  const ignore = fs.readFileSync(path.join(h.REPO, '.gitignore'), 'utf8').split(/\r?\n/);
  assert.ok(ignore.includes('.cache/'), '.cache/ must be git-ignored');
});

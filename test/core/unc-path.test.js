'use strict';
// No path from model text may make the host touch a network share: on Windows the look itself sends the user's credentials. The Windows rules
// are checked with `path.win32`, so they run on every platform.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { resolveWritten } = require('../../src/core/file-target');
const { mayReach } = require('../../src/core/safe-path');
const { scanPaths, pathOf, codePathOf } = require('../../src/core/path-scan');
const diffrebuild = require('../../src/core/diffrebuild');
const { isOutputPath } = require('../../src/core/agents-output');

const win = path.win32;
const PLACE = { cwd: 'C:\\repo', home: 'C:\\Users\\u', fallback: 'C:\\repo' };
const SHARE = '\\\\files\\team';
const HOSTILE = ['~///host/share/x', '~/\\\\host\\share', '~\\\\\\host\\share', '~//\\host/share', '\\\\host\\share', '//host/share', '/\\host\\share'];

test('no written form resolves to a network share', () => {
  for (const written of HOSTILE) {
    const found = resolveWritten(written, PLACE, win);
    assert.ok(found.refused || !/^[\\/]{2}/.test(found.abs), `${written} -> ${found.abs}`);
  }
  for (const written of ['~/\\\\h\\s', '~\\\\\\h\\s', '~///h/s', '~//x']) assert.deepEqual(resolveWritten(written, PLACE, win), { refused: true }, written);
  assert.equal(resolveWritten('~/docs/a.txt', PLACE, win).abs, 'C:\\Users\\u\\docs\\a.txt');
  assert.equal(resolveWritten('~', PLACE, win).abs, 'C:\\Users\\u');
});

test('the resolved path is checked against the trusted folders: a folder of the user on a share is reachable, another share is not', () => {
  const shared = { cwd: `${SHARE}\\repo`, home: 'C:\\Users\\u' };
  assert.equal(resolveWritten('src\\a.js', shared, win).abs, `${SHARE}\\repo\\src\\a.js`);
  assert.equal(resolveWritten('~/a.txt', { home: `${SHARE}\\home\\u` }, win).abs, `${SHARE}\\home\\u\\a.txt`);
  assert.deepEqual(resolveWritten('..\\other\\a.js', shared, win), { refused: true }, 'outside the folder, still on the share');
  assert.equal(mayReach('\\\\evil\\s\\x', [`${SHARE}\\repo`, 'C:\\Users\\u'], win), false);
  assert.equal(mayReach(`${SHARE}\\repo\\x`, ['C:\\Users\\u'], win), false);
  assert.equal(mayReach('C:\\x', [], win), true);
});

test('text such as ~///host is no path to link', () => {
  for (const written of ['~///host/share/x', '~/\\\\host\\share', '~\\\\\\host\\share', '~//host/x.txt', '~///host/share/x.js#L3']) {
    assert.equal(pathOf(written), undefined, written);
    assert.deepEqual(scanPaths(`see ${written} now`).filter((hit) => hit.path.startsWith('~')), [], written);
  }
  assert.equal(pathOf('~/a/b.txt').path, '~/a/b.txt');
});

test('the diff reader and the agent output never touch a network file a transcript names', async (t) => {
  const calls = [];
  for (const name of ['realpath', 'lstat', 'stat', 'readFile']) t.mock.method(fs.promises, name, async (file) => { calls.push(file); throw new Error('touched'); });
  assert.equal(await diffrebuild.readInside('//host/share/x', ['/repo']), undefined);
  assert.equal(await diffrebuild.readInside('\\\\host\\share\\x', ['/repo']), undefined);
  // Only the session's own folder is resolved, to see where it really is; the share is never asked about.
  assert.deepEqual(calls.filter((file) => file.includes('host')), []);
  assert.equal(isOutputPath('//host/share/tasks/a1.output', 'a1'), false);
});

test('inline code and code blocks offer no network form to look at, and every candidate the page would ask about resolves off the network', () => {
  for (const written of [...HOSTILE, '~///host/share', '~//host', '~\\/host/share']) {
    assert.equal(codePathOf(written), undefined, written);
    for (const hit of scanPaths(`run ${written} now`)) {
      const found = resolveWritten(hit.path, PLACE, win);
      assert.ok(found.refused || !/^[\\/]{2}/.test(found.abs), `${written} -> ${hit.path}`);
    }
  }
});

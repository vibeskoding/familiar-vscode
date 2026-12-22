'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const env = require('../../src/core/plugin-env');

test('the delimiter is ; on Windows and : everywhere else', () => {
  assert.equal(env.delimiterOf('win32'), ';');
  for (const platform of ['linux', 'darwin', 'freebsd']) assert.equal(env.delimiterOf(platform), ':');
});

test('pluginValue: an absolute folder and one delimiter, so every shape of the editor\'s concatenation loads', () => {
  assert.equal(env.pluginValue('/home/u/.config/Code/User/globalStorage/vibeskoding.familiar/terminal-plugin', 'linux'), '/home/u/.config/Code/User/globalStorage/vibeskoding.familiar/terminal-plugin:');
  assert.equal(env.pluginValue('/Users/u/Library/Application Support/Code/x', 'darwin'), '/Users/u/Library/Application Support/Code/x:');
  assert.equal(env.pluginValue('C:\\Users\\u\\AppData\\Roaming\\Code\\x', 'win32'), 'C:\\Users\\u\\AppData\\Roaming\\Code\\x;');
  const value = env.pluginValue('/a/b', 'linux');
  for (const user of ['', '/usr/lib/p', '/x:/y']) {
    const joined = `${value}${user}`;
    assert.equal(joined.split(':')[0], '/a/b', 'our folder is always the first entry, whole');
  }
});

test('pluginValue: never relative, never a folder that splits into two entries, no control character', () => {
  for (const bad of ['', 'work/plug', './plug', '../plug', '~/plug', undefined, null, 12, '/a\0b', '/a\nb', '/a\u007fb']) {
    assert.throws(() => env.pluginValue(bad, 'linux'), /absolute|put into/, String(bad));
  }
  assert.throws(() => env.pluginValue('/a:b/c', 'linux'), /put into/);
  assert.throws(() => env.pluginValue('C:\\a;b', 'win32'), /put into/);
  assert.equal(env.pluginValue('/a;b', 'linux'), '/a;b:', 'a semicolon is no delimiter on Linux');
  assert.throws(() => env.pluginValue('\\share\\x', 'win32'), /absolute/, 'a rooted Windows path without a drive or share');
  assert.throws(() => env.pluginValue('C:plug', 'win32'), /absolute/, 'a drive-relative Windows path');
  assert.throws(() => env.pluginValue('/a'.repeat(3000), 'linux'), /absolute/, 'over 4096 characters');
});

test('cliSupport: 2.1.280 and later are supported, earlier are not, an unreadable version is unknown (limit - 1, limit, limit + 1)', () => {
  assert.equal(env.MIN_CLI_VERSION, '2.1.280');
  const table = {
    '2.1.279': 'unsupported', '2.1.280': 'supported', '2.1.281': 'supported', '2.2.0': 'supported', '3.0.0': 'supported',
    '2.0.999': 'unsupported', '1.9.9999': 'unsupported', '2.1.280-beta.1': 'supported', '2.1.348 (Claude Code)': 'supported',
    '': 'unknown', 'abc': 'unknown', '2.1': 'unknown', undefined: 'unknown', null: 'unknown', '2.1.x': 'unknown',
  };
  for (const [version, want] of Object.entries(table)) assert.equal(env.cliSupport(version === 'undefined' ? undefined : version === 'null' ? null : version), want, version);
});

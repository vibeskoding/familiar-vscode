'use strict';
// Which bare slash commands the panel answers itself, and that the page hands exactly those to the host.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { route, ROUTED } = require('../../src/core/command-routes');
const { DIALOG } = require('../../src/core/input-commands');

const page = fs.readFileSync(path.resolve(__dirname, '..', '..', 'media', 'panel', 'composer.js'), 'utf8');
const listOf = (name) => [...new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`).exec(page)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

test('a bare command is answered by the panel; one with an argument, a skill or a prompt is typed', () => {
  assert.deepEqual(route('rewind'), { view: 'rewind' });
  assert.deepEqual(route('cost'), { view: 'usage' });
  assert.deepEqual(route('login'), { why: 'account' });
  for (const [name, rest] of [['model', 'sonnet'], ['autocompact', '500k'], ['compact', ''], ['clear', ''], ['my-skill', ''], ['init', ''], ['constructor', ''], ['statusline', '']]) {
    assert.equal(route(name, rest), undefined, `${name} ${rest}`);
  }
});

test('/resume and /continue open the list of sessions, never this chat\'s own History', () => {
  for (const name of ['resume', 'continue']) assert.deepEqual(route(name), { view: 'sessions' }, name);
  assert.equal(route('resume', 'my session'), undefined, 'with an argument it is typed');
});

test('every command that opens a screen when typed alone is answered by the panel (/statusline is a prompt of its own)', () => {
  assert.deepEqual(DIALOG.filter((name) => !route(name)), ['statusline']);
});

test('the page hands the host the same commands', () => {
  assert.deepEqual([...new Set([...listOf('PANEL_COMMANDS'), ...listOf('HOST_COMMANDS')])].sort(), [...ROUTED].sort());
});

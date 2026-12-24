'use strict';
// shellRecord is the function the shared conformance corpus maps to: the same classification on both products.
const test = require('node:test');
const assert = require('node:assert/strict');
const { shellRecord } = require('../../src/core/shell-record');

test('input: the command is exactly what lies between the tags, a leading space kept (CLI 2.1.348 writes `! echo x` as ` echo x`)', () => {
  assert.deepEqual(shellRecord('<bash-input> echo famspike</bash-input>'), { kind: 'input', command: ' echo famspike' });
  assert.deepEqual(shellRecord('<bash-input>echo nospace</bash-input>'), { kind: 'input', command: 'echo nospace' });
  assert.deepEqual(shellRecord('<bash-input>  echo two</bash-input>'), { kind: 'input', command: '  echo two' });
  assert.deepEqual(shellRecord('<bash-input></bash-input>'), { kind: 'input', command: '' });
});

test('output: stdout and stderr in one string, both tags always present, either may be empty', () => {
  assert.deepEqual(shellRecord('<bash-stdout>famspike</bash-stdout><bash-stderr></bash-stderr>'), { kind: 'output', stdout: 'famspike', stderr: '' });
  assert.deepEqual(shellRecord('<bash-stdout></bash-stdout><bash-stderr>oops\n</bash-stderr>'), { kind: 'output', stdout: '', stderr: 'oops\n' });
  assert.deepEqual(shellRecord('<bash-stdout>a\nb\n</bash-stdout><bash-stderr>c</bash-stderr>'), { kind: 'output', stdout: 'a\nb\n', stderr: 'c' });
});

test('plain text and every malformed form give null (a normal user message)', () => {
  for (const bad of [
    'hello', '', 'x <bash-input>ls</bash-input>', '<bash-input>ls</bash-input> x', ' <bash-input>ls</bash-input>', '<bash-input>ls', 'ls</bash-input>', '</bash-input>ls<bash-input>',
    '<bash-input><bash-input>ls</bash-input></bash-input>', '<bash-input>ls</bash-input><bash-input>pwd</bash-input>',
    '<bash-stdout>x</bash-stdout>', '<bash-stderr></bash-stderr><bash-stdout>x</bash-stdout>', '<bash-stdout>x</bash-stdout><bash-stderr>y</bash-stderr><bash-stdout>z</bash-stdout>',
    '<bash-stdout>a</bash-stdout><bash-stderr>b</bash-stderr>tail', '<bash-stdout><bash-stderr>q</bash-stderr></bash-stdout><bash-stderr></bash-stderr>', '<bash-stdout>x<bash-stdout></bash-stdout><bash-stderr></bash-stderr>',
  ]) assert.equal(shellRecord(bad), null, JSON.stringify(bad));
});

test('a tag of the other kind inside a record is text; only its own kind makes it ambiguous', () => {
  assert.deepEqual(shellRecord('<bash-input>a<bash-stdout>b</bash-stdout></bash-input>'), { kind: 'input', command: 'a<bash-stdout>b</bash-stdout>' });
  assert.deepEqual(shellRecord('<bash-stdout>x</bash-stdout><bash-stderr><bash-input></bash-stderr>'), { kind: 'output', stdout: 'x', stderr: '<bash-input>' });
});

test('there is no size cap: a 5 MiB output still parses', () => {
  const big = 'y'.repeat(5 * 1024 * 1024);
  assert.equal(shellRecord(`<bash-stdout>${big}</bash-stdout><bash-stderr></bash-stderr>`).stdout.length, big.length);
});

test('content that is not a string gives null', () => {
  for (const bad of [undefined, null, 5, {}, [], [{ type: 'text', text: '<bash-input>ls</bash-input>' }], true]) assert.equal(shellRecord(bad), null);
});

test('escape sequences and bidi characters are kept verbatim in the data (display makes them visible)', () => {
  const content = '<bash-stdout>\u001b[31mred\u001b[0m \u202eevil</bash-stdout><bash-stderr>\u0007</bash-stderr>';
  assert.deepEqual(shellRecord(content), { kind: 'output', stdout: '\u001b[31mred\u001b[0m \u202eevil', stderr: '\u0007' });
});

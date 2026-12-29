'use strict';
// The fork rules (src/core/fork-session.js): the CLI arguments, the name and the reading of the CLI's answer. No process is started.
const test = require('node:test');
const assert = require('node:assert/strict');
const fork = require('../../src/core/fork-session');

const SOURCE = '00000000-0000-4000-8000-000000000001';
const COPY = '00000000-0000-4000-8000-000000000002';
const NOT_AN_ANSWER = { ok: false, reason: '' };
/** The answer of CLI 2.1.357 to a fork (2026-12-30), shortened to the fields that matter. */
const answer = (extra = {}) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, session_id: COPY, result: 'Session renamed to: Fork of T', local_command: 'rename', ...extra });

test('the arguments copy the session with one local command and load nothing of the folder', () => {
  const args = fork.forkArgs(SOURCE, 'Fork of T');
  assert.deepEqual(args.slice(0, 4), ['-p', '--resume', SOURCE, '--fork-session']);
  assert.equal(args[args.indexOf('--setting-sources') + 1], 'user', 'the project\'s settings (hooks, apiKeyHelper) are not read');
  assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), { disableAllHooks: true });
  assert.ok(args.includes('--strict-mcp-config'), 'no MCP server of the folder starts');
  assert.equal(args[args.indexOf('--tools') + 1], '', 'no tool');
  assert.deepEqual(args.slice(-2), ['--', '/rename Fork of T'], 'the prompt follows the separator, as one argument');
  for (const flag of ['--bg', '--no-session-persistence', '--permission-mode', '--dangerously-skip-permissions']) assert.equal(args.includes(flag), false, flag);
});

test('an id that is not a session id never reaches the CLI', () => {
  for (const id of [undefined, null, '', 'abcd1234', '--help', `${SOURCE} --bg`, 7]) assert.throws(() => fork.forkArgs(id, 'x'), /no valid id/, String(id));
});

test('the name tells the copy from the original and stays on one line', () => {
  assert.equal(fork.forkName('Fix ünï bug 🐈'), 'Fork of Fix ünï bug 🐈');
  assert.equal(fork.forkName('two\nlines\t\u202Ehere'), 'Fork of two lines here');
  assert.equal(fork.forkName('--bg $& {title}'), 'Fork of --bg $& {title}');
  assert.equal(fork.forkName('Fork of T'), 'Fork of Fork of T');
});

test('a blank title still names the copy: /rename is never sent without an argument', () => {
  for (const title of [undefined, null, '', '  \n', '\u202E']) assert.equal(fork.forkArgs(SOURCE, fork.forkName(title)).at(-1), '/rename Fork', JSON.stringify(title));
});

test('the answer names the new session', () => {
  assert.deepEqual(fork.forkResult(answer(), SOURCE), { ok: true, sessionId: COPY });
});

test('an answer without a new session is no fork: the original\'s own id, no id, a bad id, a /rename that did not run as a command, another shape, no JSON', () => {
  for (const out of [answer({ session_id: SOURCE }), answer({ session_id: undefined }), answer({ session_id: '../../x' }), answer({ session_id: 7 }), answer({ local_command: undefined }), answer({ local_command: 'compact' }), answer({ local_command: true }), 'null', '[]', '7', '', 'renamed', undefined]) {
    assert.deepEqual(fork.forkResult(out, SOURCE), NOT_AN_ANSWER, String(out));
  }
});

test('an error of the CLI is a reason on one line, whatever else the answer holds', () => {
  assert.deepEqual(fork.forkResult(answer({ is_error: true, result: 'No conversation\n found' }), SOURCE), { ok: false, reason: 'No conversation found' });
  assert.deepEqual(fork.forkResult(answer({ is_error: true, result: { a: 1 } }), SOURCE), NOT_AN_ANSWER);
});

test('git runs no fsmonitor program for the call, and the git configuration of the environment stays', () => {
  assert.deepEqual(fork.forkEnv({ PATH: '/bin' }), { PATH: '/bin', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false' });
  const given = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: '/x/run' };
  assert.deepEqual(fork.forkEnv(given), { ...given, GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_1: 'core.fsmonitor', GIT_CONFIG_VALUE_1: 'false' }, 'the last one wins');
  assert.equal(given.GIT_CONFIG_COUNT, '1', 'the given environment is not changed');
  for (const bad of ['', 'x', '-1', '1.5', undefined]) assert.equal(fork.forkEnv({ GIT_CONFIG_COUNT: bad }).GIT_CONFIG_COUNT, '1', String(bad));
});

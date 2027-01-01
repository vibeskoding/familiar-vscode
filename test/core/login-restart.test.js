'use strict';
// Which sessions still sign in with a removed login, whether one may be started again, and with what. Made-up values only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { holdsOldLogin, restartPlan, readFlags, flagsNow, lastMode, lastModel, restartArgs } = require('../../src/core/login-restart');
const { findRefused } = require('../../src/core/login-failure');
const { hasAttach } = require('../../src/core/attach-scan');

const SID = '00000000-0000-4000-8000-000000000001';
const job = (marker, createdAt = '2027-01-01T10:00:00.000Z') => ({ createdAt, providerEnv: { CLAUDE_BG_SESSION_CREDENTIAL: marker } });
const removed = (names, at = Date.parse('2027-01-01T11:00:00Z')) => (since) => (at > since ? names : []);

test('a job holds an old login when its own credential, or an address, was removed after it was started', () => {
  assert.equal(holdsOldLogin(job('env-token'), removed(['ANTHROPIC_AUTH_TOKEN'])), true);
  assert.equal(holdsOldLogin(job('env-key'), removed(['ANTHROPIC_API_KEY'])), true);
  assert.equal(holdsOldLogin(job('env-oauth'), removed(['CLAUDE_CODE_OAUTH_TOKEN'])), true);
  assert.equal(holdsOldLogin(job('none'), removed(['ANTHROPIC_BASE_URL'])), true, 'the login would keep going to the old address');
  assert.equal(holdsOldLogin(job('env-login'), removed(['CLAUDE_CODE_USE_BEDROCK'])), true);
  assert.equal(holdsOldLogin(job('env-login'), removed(['ANTHROPIC_AUTH_TOKEN'])), false, 'it never used that token');
  assert.equal(holdsOldLogin(job('env-key'), removed(['ANTHROPIC_AUTH_TOKEN'])), false);
  for (const name of ['ANTHROPIC_CUSTOM_HEADERS', 'ANTHROPIC_VERTEX_BASE_URL', 'ANTHROPIC_FOUNDRY_API_KEY']) assert.equal(holdsOldLogin(job('env-login'), removed([name])), true, name);
  for (const name of ['ANTHROPIC_FOUNDRY_RESOURCE', 'CLAUDE_CODE_CLIENT_CERT']) assert.equal(holdsOldLogin(job('env-login'), removed([name])), true, `${name} stays with the session`);
  assert.equal(holdsOldLogin(job('env-token', '2027-01-01T12:00:00.000Z'), removed(['ANTHROPIC_AUTH_TOKEN'])), false, 'started after the removal');
  assert.equal(holdsOldLogin(job('env-token'), removed([])), false);
  for (const none of [undefined, {}, { createdAt: 'x' }]) assert.equal(holdsOldLogin(none, removed(['ANTHROPIC_BASE_URL'])), false);
});

test('only an idle session with nothing running, held by nobody, with no worktree is started again', () => {
  const idle = { id: 'aa000001', kind: 'background', state: 'done', status: 'idle', pid: 7 };
  const plan = (over = {}) => restartPlan({ row: idle, held: false, pending: 0, sharesFolder: true, ...over });
  assert.equal(plan(), 'restart');
  assert.equal(plan({ row: undefined }), 'restart', 'a session that does not run');
  for (const row of [{ ...idle, status: 'busy' }, { ...idle, status: 'waiting' }, { ...idle, state: 'working', status: undefined }]) assert.equal(plan({ row, pending: 3, sharesFolder: false }), 'later', JSON.stringify(row));
  assert.equal(plan({ held: true }), 'elsewhere');
  assert.equal(plan({ pending: 1 }), 'background');
  assert.equal(plan({ pending: undefined }), 'unknown');
  for (const sharesFolder of [false, undefined, null]) assert.equal(plan({ sharesFolder }), 'worktree', String(sharesFolder));
});

const flagsOf = (given, current) => flagsNow(readFlags(given), current);

test('the flags a session keeps are its own, with the model and mode of now', () => {
  const given = ['--model', 'sonnet', '--effort=high', '--add-dir', '/a b', '/c', '--agent', 'writer', '--name', 'x', '--resume=y', '--bg', '--', '--not-a-flag'];
  const plan = { permissionMode: 'plan' };
  assert.deepEqual(flagsOf(given, plan), ['--model', 'sonnet', '--effort', 'high', '--add-dir', '/a b', '--add-dir', '/c', '--agent', 'writer', '--permission-mode', 'plan']);
  assert.deepEqual(flagsOf(['--model', 'sonnet', '--permission-mode', 'plan'], { model: 'claude-opus-5-5', permissionMode: 'acceptEdits' }), ['--model', 'claude-opus-5-5', '--permission-mode', 'acceptEdits']);
  assert.deepEqual(flagsOf([], { model: '<synthetic>', effort: '-x', permissionMode: 'default' }), ['--permission-mode', 'default']);
  assert.deepEqual(restartArgs({ sessionId: SID, name: 'My work', flags: ['--model', 'opus'] }), ['--resume', SID, '--bg', '--name=My work', '--model', 'opus']);
});

test('a flag that is neither kept nor safe to leave out, or a value that cannot be read, gives no flags at all', () => {
  for (const name of ['--disallowedTools', '--allowedTools', '--tools', '--permission-prompt-tool', '--strict-mcp-config', '--mcp-config', '--setting-sources', '--append-system-prompt', '--settings', '--unheard-of']) {
    assert.equal(readFlags(['--model', 'sonnet', name, 'value']), undefined, name);
  }
  for (const given of [['--model', 7], ['--model'], ['--model', '--effort'], ['a stray word']]) assert.equal(readFlags(given), undefined, JSON.stringify(given));
  assert.equal(readFlags(['--settings', '/own/k.json'], (file) => (file === '/own/k.json' ? 'k' : undefined)).settings, 'k');
});

test('skipping permissions comes back only in the Bypass mode; in another it stays a choice', () => {
  const skip = '--dangerously-skip-permissions';
  const allow = '--allow-dangerously-skip-permissions';
  assert.deepEqual(flagsOf([skip], { permissionMode: 'plan' }), [allow, '--permission-mode', 'plan']);
  assert.deepEqual(flagsOf([allow, skip], { permissionMode: 'default' }), [allow, '--permission-mode', 'default']);
  assert.deepEqual(flagsOf([skip], { permissionMode: 'bypassPermissions' }), [skip, '--permission-mode', 'bypassPermissions']);
});

test('without a known mode of now there are no flags, whatever the session started with', () => {
  for (const given of [[], ['--model', 'sonnet'], ['--permission-mode', 'auto'], ['--dangerously-skip-permissions']]) {
    for (const permissionMode of [undefined, '', '-x', 'dontAsk', 7]) assert.equal(flagsOf(given, { permissionMode }), undefined, `${given} ${permissionMode}`);
  }
  for (const given of [undefined, null, 'x', {}]) assert.equal(readFlags(given), undefined, `flags ${JSON.stringify(given)}`);
});

const user = (text, over = {}) => ({ type: 'user', uuid: `u-${text}`, message: { role: 'user', content: text }, ...over });
const reply = (model, over = {}) => ({ type: 'assistant', uuid: `a-${model}`, message: { model, content: [{ type: 'text', text: 'ok' }] }, ...over });
const refused = reply('<synthetic>', { isApiErrorMessage: true, error: 'authentication_failed', timestamp: '2027-01-01T11:00:00.000Z', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } });

test('the model and mode of now are the last ones the records name', () => {
  const records = [user('a', { permissionMode: 'default' }), reply('claude-sonnet-5-6'), { type: 'permission-mode', permissionMode: 'plan' }, refused];
  assert.deepEqual([lastMode(records), lastModel(records)], ['plan', 'claude-sonnet-5-6']);
  assert.deepEqual([lastMode([]), lastModel([])], [undefined, undefined]);
  // Neither a subagent's record nor one copied from another conversation says the mode of this one.
  const others = [{ type: 'permission-mode', permissionMode: 'bypassPermissions', isSidechain: true }, user('b', { permissionMode: 'bypassPermissions', forkedFrom: { sessionId: 'x' } }),
    user('c', { permissionMode: 'bypassPermissions', sessionId: 'another' }), { type: 'system', permissionMode: 'bypassPermissions' }];
  assert.equal(lastMode([...records, ...others], SID), 'plan');
  assert.equal(lastMode(others, SID), undefined);
});

test('a refused turn is found while it is the last word, with the message to send again', () => {
  const found = findRefused([user('first'), reply('m'), user('please do it'), refused]);
  assert.deepEqual([found.prompt, found.at], ['please do it', Date.parse('2027-01-01T11:00:00Z')]);
  assert.equal(findRefused([user('x'), refused, user('again')]), undefined, 'a later message makes it history');
  assert.equal(findRefused([user('x'), refused, reply('m')]), undefined);
  assert.equal(findRefused([user([{ type: 'image', source: {} }]), refused]).prompt, undefined, 'a picture cannot be sent again from its words');
  assert.equal(findRefused([user('x'), reply('<synthetic>', { isApiErrorMessage: true, error: 'rate_limit' })]), undefined);
  assert.equal(findRefused([]), undefined);
});

test('an attached terminal is found by its command line; where the processes cannot be read it is not known', async () => {
  const table = { 11: 'node\0server.js\0', 12: '/usr/bin/claude\0attach\0aa000001\0', 13: 'grep\0attach\0other\0' };
  const fsp = { readdir: async () => [...Object.keys(table), 'self'], readFile: async (file) => table[file.split('/')[2]] };
  assert.equal(await hasAttach('aa000001', { platform: 'linux', fsp }), true);
  assert.equal(await hasAttach('aa000002', { platform: 'linux', fsp }), false);
  assert.equal(await hasAttach('aa000001', { platform: 'darwin', run: async () => 'x\n/usr/local/bin/claude attach aa000001\n' }), true);
  assert.equal(await hasAttach('aa000001', { platform: 'win32' }), undefined);
  assert.equal(await hasAttach('aa000001', { platform: 'linux', fsp: { readdir: async () => { throw new Error('no /proc'); } } }), undefined);
});

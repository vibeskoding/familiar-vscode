'use strict';
// Which sessions still sign in with a removed login, and which refused turn can be sent again. Made-up values only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { holdsOldLogin } = require('../../src/core/login-held');
const { findRefused } = require('../../src/core/login-failure');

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

const user = (text) => ({ type: 'user', uuid: `u-${text}`, message: { role: 'user', content: text } });
const reply = (model, over = {}) => ({ type: 'assistant', uuid: `a-${model}`, message: { model, content: [{ type: 'text', text: 'ok' }] }, ...over });
const refused = reply('<synthetic>', { isApiErrorMessage: true, error: 'authentication_failed', timestamp: '2027-01-01T11:00:00.000Z', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } });

test('a refused turn is found while it is the last word, with the message to send again', () => {
  const found = findRefused([user('first'), reply('m'), user('please do it'), refused]);
  assert.deepEqual([found.prompt, found.at], ['please do it', Date.parse('2027-01-01T11:00:00Z')]);
  assert.equal(findRefused([user('x'), refused, user('again')]), undefined, 'a later message makes it history');
  assert.equal(findRefused([user('x'), refused, reply('m')]), undefined);
  assert.equal(findRefused([user([{ type: 'image', source: {} }]), refused]).prompt, undefined, 'a picture cannot be sent again from its words');
  assert.equal(findRefused([user('x'), reply('<synthetic>', { isApiErrorMessage: true, error: 'rate_limit' })]), undefined);
  assert.equal(findRefused([]), undefined);
});

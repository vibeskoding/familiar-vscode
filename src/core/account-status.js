'use strict';
// Who the installed CLI is signed in as (no `vscode` import): `claude auth status` (JSON, and `--text` for what only the text says: the credential variable and
// the address of a gateway), no model turn, no transcript, no token in our hands. https://code.claude.com/docs/en/cli-reference (`claude auth status`, read
// 2027-01-01); shapes captured on CLI 2.1.357 with made-up credentials in a scratch HOME (docs/chat-panel/spikes/login-change.md).
// The e-mail and the organization are for the Status view only: they are never logged, stored or sent anywhere else.
const crypto = require('crypto');
const host = require('./host');

/** User settings and managed settings, as a new session reads them; the project settings of a folder are left out. */
/** The first CLI with `auth status`; an older one may take the two words as a prompt and send them to the model. */
const STATUS_FROM = Object.freeze([2, 1, 41]);
const STATUS_ARGS = Object.freeze(['--setting-sources', 'user', 'auth', 'status']);
const STATUS_TIMEOUT_MS = 15000;
const MAX_TEXT = 200;

const str = (v) => (typeof v === 'string' ? v.slice(0, MAX_TEXT) : '');
const CLOUDS = Object.freeze({ bedrock: 'Amazon Bedrock', vertex: 'Google Vertex AI', foundry: 'Microsoft Foundry' });

/** The value of the line `<name>: <value>` of the text form, or ''. O(lines). */
function lineOf(text, name) {
  const found = String(text || '').split('\n').find((line) => line.startsWith(`${name}:`));
  return found ? str(found.slice(name.length + 1).trim()) : '';
}

/** The host and port of an address, never its path, user or query (a token may sit in any of them). */
function hostOf(address) {
  try {
    return new URL(address).host.slice(0, MAX_TEXT);
  } catch {
    return '';
  }
}

/** How the CLI signs in: `claude`, `longToken`, `token`, `apiKey`, `helper`, `cloud`, `none` or `other`. A `token` with a gateway address is a gateway token. */
function howOf(json, source) {
  if (json.loggedIn === false || json.authMethod === 'none') return 'none';
  if (json.authMethod === 'claude.ai') return 'claude';
  if (json.authMethod === 'api_key') return 'apiKey';
  if (json.authMethod === 'api_key_helper') return 'helper';
  if (json.authMethod === 'third_party') return 'cloud';
  if (json.authMethod === 'oauth_token') return source === 'CLAUDE_CODE_OAUTH_TOKEN' ? 'longToken' : 'token';
  return 'other';
}

/**
 * The account from the JSON (parsed) and the text of `auth status`; undefined when the JSON says nothing about a sign-in. Every field is read defensively:
 * a missing or unknown one is empty. O(text).
 */
function parseStatus(json, text = '') {
  if (!json || typeof json !== 'object' || (typeof json.authMethod !== 'string' && typeof json.loggedIn !== 'boolean')) return undefined;
  const source = lineOf(text, 'Auth token') || lineOf(text, 'API key') || str(json.apiKeySource);
  const provider = str(json.apiProvider);
  const ends = Date.parse(json.loginExpiresAt);
  const how = howOf(json, source);
  return {
    how,
    source,
    provider,
    cloud: how === 'cloud' ? lineOf(text, 'API provider') || CLOUDS[provider] || provider : '',
    host: hostOf(lineOf(text, 'Anthropic base URL')),
    email: str(json.email),
    organization: str(json.orgName),
    plan: str(json.subscriptionType),
    loginEndsAt: Number.isFinite(ends) ? ends : null,
  };
}

/** A name for the login in use, equal for equal logins: compared in memory, never stored. Nothing secret goes into it (the CLI gives none). */
function loginKey(account) {
  if (!account) return '';
  return crypto.createHash('sha256').update(JSON.stringify([account.how, account.source, account.provider, account.host, account.email, account.organization])).digest('base64url');
}

/** What `auth status` printed, also when it exits 1 (not signed in). */
async function outputOf(run, file, args, options) {
  try {
    return await run(file, args, options);
  } catch (err) {
    if (typeof err.stdout === 'string' && err.stdout.trim()) return err.stdout;
    throw err;
  }
}

/**
 * Ask the CLI who it is signed in as: both forms at once, in `cwd` (a private folder of the extension), with `env` (the environment of the moment).
 * Resolves the account; rejects with `code` when the CLI cannot be run, does not answer in time, or prints something else. Two processes, about 60 ms.
 */
async function readAccount({ claudePath, cwd, env, run = host.run, timeoutMs = STATUS_TIMEOUT_MS, signal }) {
  const options = { cwd, env, timeoutMs, signal };
  const [json, text] = await Promise.all([
    outputOf(run, claudePath, [...STATUS_ARGS], options),
    // The text only adds the variable's name and a gateway's address: without it the account is still right.
    outputOf(run, claudePath, [...STATUS_ARGS, '--text'], options).catch(() => ''),
  ]);
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    parsed = undefined;
  }
  const account = parseStatus(parsed, text);
  if (!account) throw Object.assign(new Error('the CLI gave no account'), { code: 'ENOACCOUNT' });
  return account;
}

module.exports = { STATUS_FROM, STATUS_ARGS, STATUS_TIMEOUT_MS, parseStatus, loginKey, readAccount };

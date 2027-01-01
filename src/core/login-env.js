'use strict';
// The environment of the programs Familiar starts (no `vscode` import). Visual Studio Code may have inherited a credential of an earlier login: it was
// started from a session's shell, which carries what the settings held then. Passed on, it would win over the login of now
// (https://code.claude.com/docs/en/authentication#authentication-precedence, read 2027-01-01), so it is left out. One the user's own shell exports stays.
// The extension host's own `process.env` is never changed: other extensions share it. Names only; no value is read, kept or compared.

/*
 * The variables of a settings `env` block (or of an environment) that make up a login (https://code.claude.com/docs/en/env-vars, read 2027-01-01).
 * No require here: host.js loads this file.
 */
/** These choose the credential, the provider or the address requests go to: one of them left over is what tells that a login is. */
const CREDENTIAL_VARIABLES = Object.freeze([
  'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_REFRESH_TOKEN', 'ANTHROPIC_PROFILE', 'ANTHROPIC_FEDERATION_RULE_ID',
  'ANTHROPIC_AWS_API_KEY', 'ANTHROPIC_FOUNDRY_API_KEY', 'ANTHROPIC_FOUNDRY_AUTH_TOKEN', 'AWS_BEARER_TOKEN_BEDROCK',
  'ANTHROPIC_BASE_URL', 'ANTHROPIC_AWS_BASE_URL', 'ANTHROPIC_BEDROCK_BASE_URL', 'ANTHROPIC_BEDROCK_MANTLE_BASE_URL', 'ANTHROPIC_FOUNDRY_BASE_URL',
  'ANTHROPIC_GOOGLE_CLOUD_BASE_URL', 'ANTHROPIC_VERTEX_BASE_URL', 'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_VERTEX',
]);
/** These belong to such a login and go with it, and say nothing by themselves: headers (which can carry an authorization), certificates, identifiers, flags. */
const COMPANION_VARIABLES = Object.freeze([
  'ANTHROPIC_CUSTOM_HEADERS', 'CLAUDE_CODE_CLIENT_CERT', 'CLAUDE_CODE_CLIENT_KEY', 'CLAUDE_CODE_CLIENT_KEY_PASSPHRASE', 'CLAUDE_CODE_OAUTH_SCOPES',
  'ANTHROPIC_ORGANIZATION_ID', 'ANTHROPIC_WORKSPACE_ID', 'ANTHROPIC_AWS_WORKSPACE_ID', 'ANTHROPIC_FOUNDRY_RESOURCE', 'ANTHROPIC_GOOGLE_CLOUD_PROJECT',
  'ANTHROPIC_GOOGLE_CLOUD_LOCATION', 'ANTHROPIC_GOOGLE_CLOUD_WORKSPACE_ID', 'ANTHROPIC_VERTEX_PROJECT_ID', 'CLAUDE_CODE_SKIP_ANTHROPIC_AWS_AUTH',
  'CLAUDE_CODE_SKIP_ANTHROPIC_GOOGLE_CLOUD_AUTH', 'CLAUDE_CODE_SKIP_BEDROCK_AUTH', 'CLAUDE_CODE_SKIP_FOUNDRY_AUTH', 'CLAUDE_CODE_SKIP_MANTLE_AUTH',
  'CLAUDE_CODE_SKIP_VERTEX_AUTH', 'ANTHROPIC_CONFIG_DIR',
]);
const LOGIN_VARIABLES = Object.freeze([...CREDENTIAL_VARIABLES, ...COMPANION_VARIABLES]);
/** The credential variables that are a secret themselves: set in the settings, it takes the place of any other login. */
const SECRET_VARIABLES = Object.freeze([
  'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_REFRESH_TOKEN', 'ANTHROPIC_AWS_API_KEY', 'ANTHROPIC_FOUNDRY_API_KEY',
  'ANTHROPIC_FOUNDRY_AUTH_TOKEN', 'AWS_BEARER_TOKEN_BEDROCK',
]);
/** The credential variables that say where requests go (a Foundry resource names the host): a secret of unknown origin is never sent there. */
const ADDRESS_VARIABLES = Object.freeze([...CREDENTIAL_VARIABLES.filter((name) => name.endsWith('_BASE_URL')), 'ANTHROPIC_FOUNDRY_RESOURCE']);
/** One of these set in the settings displaces what was passed on. Custom headers can carry an authorization, which must not go to a passed-on address. */
const DISPLACING_VARIABLES = Object.freeze([...SECRET_VARIABLES, ...ADDRESS_VARIABLES, 'ANTHROPIC_CUSTOM_HEADERS']);
/** Set in the shell of a command a session runs: what such a shell passed on is the session's, not the user's. */
const SESSION_MARKERS = Object.freeze(['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID']);

/**
 * The safe start, until the first look at the settings has decided (login-state.js): in an environment a session's shell passed on, every login variable
 * is left out, also those the settings set, which the CLI applies itself. O(names).
 */
function startNames(env) {
  if (!SESSION_MARKERS.some((marker) => env[marker] !== undefined)) return [];
  const inherited = LOGIN_VARIABLES.filter((name) => env[name] !== undefined);
  return inherited.some((name) => CREDENTIAL_VARIABLES.includes(name)) ? inherited : [];
}

/** The names left out now. */
let stale = startNames(process.env);

/**
 * Which login variables of `env` are left over. Only an environment a session's shell passed on can carry the settings' login, and it carries the user's
 * own exports too. Two things say it must not be used: the user settings hold a secret or an address now (`configured`), so what was passed on would be a
 * second login beside it, its address or headers would get that secret, or that address would get its secret; or one of the credential names passed on was
 * held by them before (`removed`). Then every login variable the settings do not set now goes, and the CLI applies the configured ones itself. This also
 * takes a token the user's own shell exports for an address in the settings: nothing tells it from a left-over one, and a wrong guess would send a token to
 * another host. With neither, everything stays, as it does without a session marker: a provider flag in the settings sends nothing elsewhere. O(names).
 */
function staleNames({ env, configured = [], removed = [] }) {
  if (!SESSION_MARKERS.some((marker) => env[marker] !== undefined)) return [];
  const inherited = LOGIN_VARIABLES.filter((name) => env[name] !== undefined);
  const gone = inherited.some((name) => CREDENTIAL_VARIABLES.includes(name) && removed.includes(name));
  if (!gone && !configured.some((name) => DISPLACING_VARIABLES.includes(name))) return [];
  return inherited.filter((name) => !configured.includes(name));
}

function setStale(names) {
  stale = [...names];
}

/** `base` without the left-over variables; `base` itself when there are none. O(variables). */
function current(base = process.env) {
  if (!stale.some((name) => base[name] !== undefined)) return base;
  const out = { ...base };
  for (const name of stale) delete out[name];
  return out;
}

/** What a terminal is told so it does not get the left-over variables (`env` of `createTerminal`: null removes), or undefined when there are none. */
function terminalEnv(given) {
  if (!stale.length) return given;
  return { ...given, ...Object.fromEntries(stale.map((name) => [name, null])) };
}

module.exports = { CREDENTIAL_VARIABLES, COMPANION_VARIABLES, SECRET_VARIABLES, ADDRESS_VARIABLES, DISPLACING_VARIABLES, LOGIN_VARIABLES, SESSION_MARKERS, startNames, staleNames, setStale, current, terminalEnv };

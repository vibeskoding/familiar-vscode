'use strict';
// The environment of the programs Familiar starts (no `vscode` import). Visual Studio Code may have inherited a credential of an earlier login: it was
// started from a session's shell, or the settings held the variable and no longer do. Passed on, it would win over the login of now
// (https://code.claude.com/docs/en/authentication#authentication-precedence, read 2027-01-01), so it is left out. One the user's own shell exports stays.
// The extension host's own `process.env` is never changed: other extensions share it. Names only; no value is read, kept or compared.

/** The variables of a settings `env` block (or of an environment) that choose the credential or the address requests go to. No require here: host.js loads this file. */
const CREDENTIAL_VARIABLES = Object.freeze([
  'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
]);
/** Set in the shell of a command a session runs: what such a shell passed on is the session's, not the user's. */
const SESSION_MARKERS = Object.freeze(['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID']);

/** The names left out now. */
let stale = [];

/**
 * Which credential variables of `env` are left over. `configured` are the names the user settings set now (the CLI applies those itself), `removed` the
 * names they held and no longer do. One left-over variable takes the rest with it: a token and the address it belongs to must not be split. O(names).
 */
function staleNames({ env, configured = [], removed = [] }) {
  const own = CREDENTIAL_VARIABLES.filter((name) => env[name] !== undefined && !configured.includes(name));
  const inherited = SESSION_MARKERS.some((marker) => env[marker] !== undefined);
  return own.some((name) => inherited || removed.includes(name)) ? own : [];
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

module.exports = { CREDENTIAL_VARIABLES, SESSION_MARKERS, staleNames, setStale, current, terminalEnv };

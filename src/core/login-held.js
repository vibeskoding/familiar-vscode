'use strict';
// Which running sessions still sign in with a login taken out of the settings (no `vscode` import). A session follows a new or changed credential by
// itself, never a removed one, and `claude respawn` keeps it too (docs/chat-panel/spikes/login-change.md, CLI 2.1.357). Familiar only says so.
const { LOGIN_VARIABLES } = require('./login-env');

/** What a job record's `providerEnv.CLAUDE_BG_SESSION_CREDENTIAL` says it was started with, and the variable that gave it. */
const TOKEN_VARIABLE = Object.freeze({ 'env-token': 'ANTHROPIC_AUTH_TOKEN', 'env-key': 'ANTHROPIC_API_KEY', 'env-oauth': 'CLAUDE_CODE_OAUTH_TOKEN' });
/**
 * Removed, these leave the session where it was, whatever its marker says: addresses, providers, the credentials no marker names, and everything that
 * belongs to a login, such as headers that carry the authorization, also when another login is set now (login-env.js).
 */
const ALWAYS_HELD = Object.freeze(LOGIN_VARIABLES.filter((name) => !Object.values(TOKEN_VARIABLE).includes(name)));

/**
 * Whether the job still signs in with what the settings no longer hold. `job` is its state record; `removedSince(time)` the login variables removed
 * from the user settings after `time` (login-state.js). O(names).
 */
function holdsOldLogin(job, removedSince) {
  if (!job || !job.providerEnv) return false;
  const created = Date.parse(job.createdAt);
  // Without the time it was started, it cannot be said that a removal is later than it.
  if (!Number.isFinite(created)) return false;
  const own = TOKEN_VARIABLE[job.providerEnv.CLAUDE_BG_SESSION_CREDENTIAL];
  return removedSince(created).some((name) => name === own || ALWAYS_HELD.includes(name));
}

module.exports = { TOKEN_VARIABLE, ALWAYS_HELD, holdsOldLogin };

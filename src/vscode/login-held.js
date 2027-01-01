'use strict';
// A background session that still signs in with a removed login (core/login-held.js) says so in its chat, once per session and login change, until the
// line is answered or closed. Nothing of the session is stopped, removed or started, and no message is held back (docs/chat-panel/spikes/login-change.md).
const { ids, sources } = require('../core');
const { holdsOldLogin } = require('../core/login-held');

/** How old the listing that says which job a session is may be: the job's record is read from disk each time. */
const LISTING_AGE_MS = 10000;

class LoginHeld {
  /**
   * `deps`: `configDir`, `removedSince(time)` (login-state.js), `agents` (`listLight({ maxAgeMs })`), `say(sessionId)` (puts the line into the chat of
   * the session; false when none is on screen), `trusted()` (the workspace: without it nothing is listed or read).
   */
  constructor({ configDir, removedSince, agents, say, trusted = () => false }) {
    Object.assign(this, { configDir, removedSince, agents, say, trusted });
    this.said = new Set();
    /** The sessions whose line was answered or closed. */
    this.closed = new Set();
  }

  /** The login changed: a session that still holds a removed one says so again. */
  forget() {
    this.said.clear();
    this.closed.clear();
  }

  /** The line of the session was answered or closed. */
  close(sessionId) {
    this.closed.add(sessionId);
  }

  /** A chat of the session has a new page: what the one before showed is gone with it. Never rejects. */
  again(sessionId) {
    this.said.delete(sessionId);
    return this.tell(sessionId);
  }

  /** Resolves true when the session still has a removed login, after saying so where it was not said yet. Never rejects. */
  async tell(sessionId) {
    try {
      if (!this.trusted() || !this.removedSince(0).length) return false;
      if (this.said.has(sessionId) || this.closed.has(sessionId)) return true;
      if (!await this.holds(sessionId)) return false;
      // Looked at once more: two looks may have run side by side.
      if (!this.said.has(sessionId) && this.say(sessionId)) this.said.add(sessionId);
      return true;
    } catch {
      return false;
    }
  }

  /** O(rows). */
  async holds(sessionId) {
    const rows = await this.agents.listLight({ maxAgeMs: LISTING_AGE_MS });
    const mine = rows.filter((row) => row.sessionId === sessionId && row.kind === 'background' && ids.isJobId(row.id));
    const row = mine.find((candidate) => candidate.pid) || mine[0];
    const read = row && await sources.readJobState(this.configDir, row.id);
    return Boolean(read && read.job && holdsOldLogin(read.job, this.removedSince));
  }
}

module.exports = { LoginHeld };
